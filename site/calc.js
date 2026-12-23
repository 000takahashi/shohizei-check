/*
 * 食料品の消費税1% 試算（計算だけ・画面に依存しない）
 *
 * 出典: 国税庁「飲食料品に係る2年間の消費税率引下げについて」（令和8年12月）。
 * 令和8年12月14日に成立した法律（飲食料品に係る消費税率の臨時的な引下げ等の法律）にもとづく。
 *
 * 金額はすべて「税抜き・1年分」。税は国と地方を合わせた率で計算する目安。
 * 端数処理、75%ルール、経過措置の8%取引は扱わない。
 * インボイスの2割・3割特例は、個人で条件に当てはまると本人が確かめた時（p.tokurei）だけ比べる。
 *   1%の食品の売上の税は、簡易課税と同じく全額を差し引く（法律の第4条・第7条）。
 *   令和8年分＝2割特例、令和9年分・10年分＝3割特例（国税庁「令和8年度税制改正特集」）。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.Shokuhin = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const RATE = { std: 0.10, foodNow: 0.08, foodCut: 0.01 };
  const CUT_START = "2027-04-01"; // 令和9年4月1日
  const CUT_END = "2029-03-31";   // 令和11年3月31日
  const PRICE_DISPLAY = { from: "2027-02-01", to: "2027-05-31" }; // 総額表示の特例

  // 簡易課税のみなし仕入率（事業区分）
  const KUBUN = {
    1: { name: "第1種（卸売）", rate: 0.9 },
    2: { name: "第2種（小売）", rate: 0.8 },
    3: { name: "第3種（製造・持ち帰りの調理品など）", rate: 0.7 },
    4: { name: "第4種（飲食店の店内飲食など）", rate: 0.6 },
    5: { name: "第5種（サービス業など）", rate: 0.5 },
    6: { name: "第6種（不動産業）", rate: 0.4 },
  };

  const LIMIT = { exempt: 10_000_000, simple: 50_000_000 };
  // インボイスの登録で免税から課税になった個人の特例（売上の税のこの割合を納める）
  const TOKUREI = { now: 0.2, cut: 0.3 }; // 令和8年分は2割、令和9年分・10年分は3割
  // 2割・3割特例を受けた次の課税期間から簡易課税にする時の届出の期限（その期間の申告期限まで。個人は翌年3月31日）
  const SIMPLE_AFTER_TOKUREI = { individual: "2028-03-31" }; // 令和9年分から簡易課税にする場合

  // インボイスの無い相手からの仕入れの税を、本則課税で引ける割合（経過措置）。仕入れをした月で決まる。
  // 令和8年度の改正（国税庁「インボイス制度に関する令和8年度税制改正について」）:
  //   〜令和8年9月 80%、令和8年10月〜令和10年9月 70%、令和10年10月〜令和12年9月 50%、
  //   令和12年10月〜令和13年9月 30%、令和13年10月から 0%。
  // 課税期間の途中で変わる時は、仕入れが1年を通して同じ割合で出ると仮定し、月の数で按分する。
  const NO_INVOICE_STEPS = [
    { from: 202310, rate: 0.8 }, { from: 202610, rate: 0.7 }, { from: 202810, rate: 0.5 },
    { from: 203010, rate: 0.3 }, { from: 203110, rate: 0 },
  ];
  const NO_INVOICE_RATE = 0.7; // 期間を渡さない呼び出しの既定（令和8年10月〜令和10年9月の割合）
  const NO_INVOICE_SOURCE = "https://www.nta.go.jp/taxes/shiraberu/zeimokubetsu/shohi/keigenzeiritsu/invoice-review/index.htm";
  function noInvoiceRateAt(ym) {
    let r = NO_INVOICE_STEPS[0].rate;
    NO_INVOICE_STEPS.forEach((x) => { if (ym >= x.from) r = x.rate; });
    return r;
  }
  function monthsOf(start, end) {
    const out = [];
    let y = Number(start.slice(0, 4)), m = Number(start.slice(5, 7));
    const ey = Number(end.slice(0, 4)), em = Number(end.slice(5, 7));
    while (y < ey || (y === ey && m <= em)) { out.push(y * 100 + m); m++; if (m > 12) { m = 1; y++; } }
    return out;
  }
  const isCutMonth = (ym) => ym >= 202704 && ym <= 202903;
  /**
   * 課税期間のうち、1%の月（which='cut'）か8%の月（which='now'）か全部（省略）の、経過措置の割合の平均。
   * 当てはまる月が無ければ null。
   */
  function noInvoiceRateAvg(start, end, which) {
    const ms = monthsOf(start, end).filter((ym) => (which === "cut" ? isCutMonth(ym) : which === "now" ? !isCutMonth(ym) : true));
    if (!ms.length) return null;
    return ms.reduce((a, ym) => a + noInvoiceRateAt(ym), 0) / ms.length;
  }

  // 高額特定資産（税抜1,000万円以上の棚卸資産・調整対象固定資産）を本則課税の期間に取得した時の決まり（国税庁 No.6502）。
  // 取得した課税期間の初日から3年を経過する日の属する課税期間までは、簡易課税・免税（・2割/3割特例）を選べない。
  // 自分で建てた資産は、完成した課税期間の初日から数える（入力は「完成した月」）。
  const HIGH_ASSET_SOURCE = "https://www.nta.go.jp/taxes/shiraberu/taxanswer/shohi/6502.htm";
  /** ym（YYYY-MM）を含む課税期間の初日。個人は1月1日、法人は決算月の翌月1日。 */
  function periodStartOf(ym, who, endMonth) {
    const y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7));
    if (who !== "corporate") return y + "-01-01";
    const e = Math.min(12, Math.max(1, Math.floor(Number(endMonth) || 3)));
    const sm = (e % 12) + 1; // 期首の月
    const sy = m >= sm ? y : y - 1;
    return sy + "-" + String(sm).padStart(2, "0") + "-01";
  }
  /** 取得の月から、制限がかかる最後の日（3年を経過する日）。おかしな月は null。 */
  function highAssetLimit(ym, who, endMonth) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(ym || ""))) return null;
    const st = periodStartOf(ym, who, endMonth);
    const d = new Date(Date.UTC(Number(st.slice(0, 4)) + 3, Number(st.slice(5, 7)) - 1, 1) - 86400000);
    return d.toISOString().slice(0, 10);
  }
  /**
   * その課税期間に、高額特定資産の制限がかかるか。
   * highAsset が真で月（highAssetDate）が無い・読めない時は、どの期間も制限ありとして扱う（安全側。見通しは断定しない）。
   */
  function highAssetBound(p, start, end) {
    if (!truthy(p.highAsset)) return false;
    const lim = highAssetLimit(p.highAssetDate, p.who, p.endMonth);
    if (!lim || !start) return true;
    // 取得した課税期間の次の期間から、3年を経過する日を含む期間まで。
    // 取得した期間そのものは、本則課税で買った時だけ決まりがかかる（その期間はすでに本則課税）ので、ここでは制限にしない
    return start <= lim && start > periodStartOf(String(p.highAssetDate), p.who, p.endMonth);
  }

  // 業種ごとの初期値（画面の「おすすめの区分」）
  const PRESETS = {
    restaurant: { label: "飲食店（店内飲食が中心）", foodKubun: 3, otherKubun: 4 },
    takeout: { label: "持ち帰り・弁当・惣菜", foodKubun: 3, otherKubun: 4 },
    wholesale: { label: "食品の卸（仕入れ先）", foodKubun: 1, otherKubun: 1 },
    retail: { label: "食品の小売（スーパー・商店）", foodKubun: 2, otherKubun: 2 },
    maker: { label: "食品の製造・加工", foodKubun: 3, otherKubun: 3 },
  };

  function truthy(v) {
    return v === true || v === 1 || v === "1" || v === "true" || v === "yes";
  }

  function num(v) {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  /**
   * 1年分の税額を、本則・簡易・免税で比べる。
   * @param {object} p
   *   eatIn       店内飲食・ケータリングの売上（10%のまま）
   *   foodSales   飲食料品の販売（持ち帰り・出前・卸・小売。8%→1%）
   *   otherSales  その他の売上（酒・雑貨など10%）
   *   foodBuy     飲食料品の仕入れ（8%→1%）
   *   otherBuy    10%の仕入れ・経費（酒、消耗品、家賃、光熱費、設備など）
   *   appFee      出前アプリ（Uber Eats・出前館など）に払う手数料。10%の経費として引く（任意）
   *   deliveryFee 店の売上になる配達料（食べ物と別に請求する分。アプリが店に代わって受け取る分も含む）。10%の売上（任意）
   *   deliveryKubun 配達料の簡易課税の区分（省略時 4＝飲食店の出前。取引ごとに判定するので本人が選ぶ）
   *   foodKubun / eatInKubun / otherKubun  簡易課税の区分（1〜6）
   *   baseSales   基準期間（2年前）の課税売上高
   *   invoice     インボイス発行事業者の登録をしている（true なら免税は選べない）
   *   specifiedOver 特定期間（前年の1〜6月など）の売上と給与がどちらも1,000万円を超えた
   *   foodRate    飲食料品の税率（省略時 1%）
   *   tokurei     インボイスの登録で免税から課税になった個人で、2割・3割特例の条件に当てはまる（本人が確かめた）
   *   tokureiRate 特例の割合（省略時 0.3）
   *   noInvoiceFoodPct  食材の仕入れのうち、インボイス（登録番号のある請求書）が無い相手からの割合（%・任意）
   *   noInvoiceOtherPct 10%の仕入れ・経費のうち、インボイスが無い相手からの割合（%・任意）
   *   noInvoicePct 古い呼び出し用。上の2つが無い時に、両方へ同じ割合として使う
   *   noInvoiceRate その期間に、インボイスの無い仕入れの税を本則課税で引ける割合（省略時 0.7。compare・見通しが月から決めて渡す）
   *   highAsset   この課税期間に、高額特定資産の制限がかかる（compare・見通しは highAssetDate と期間から決めて渡す）。
   *               この間は簡易課税・免税・2割/3割特例を選べない
   */
  function compute(p) {
    const s = {
      eatIn: num(p.eatIn), food: num(p.foodSales), other: num(p.otherSales),
      foodBuy: num(p.foodBuy), otherBuy: num(p.otherBuy),
      appFee: num(p.appFee), delivery: num(p.deliveryFee),
    };
    const fr = p.foodRate === undefined ? RATE.foodCut : p.foodRate;
    const kFood = KUBUN[p.foodKubun] ? p.foodKubun : 2;
    const kEat = KUBUN[p.eatInKubun] ? p.eatInKubun : 4;
    const kOther = KUBUN[p.otherKubun] ? p.otherKubun : 2;
    const kDel = KUBUN[p.deliveryKubun] ? p.deliveryKubun : 4;

    const salesTax = {
      eatIn: s.eatIn * RATE.std,
      food: s.food * fr,
      other: s.other * RATE.std,
      delivery: s.delivery * RATE.std,
    };
    const salesTaxTotal = salesTax.eatIn + salesTax.food + salesTax.other + salesTax.delivery;
    const appFeeTax = s.appFee * RATE.std;
    // インボイスの無い相手からの仕入れは、本則課税でも経過措置の割合しか引けない（出前アプリは登録している前提）
    // 食材と10%の仕入れ・経費で、インボイスが無い割合を別々に持つ（税率が違うので、まとめた割合では税額がずれる）。
    // 古い呼び出しの noInvoicePct は、両方に同じ割合として使う
    const pct = (v) => Math.min(num(v), 100) / 100;
    const has = (v) => v !== undefined && v !== null && v !== "";
    const noInvFood = pct(has(p.noInvoiceFoodPct) ? p.noInvoiceFoodPct : p.noInvoicePct);
    const noInvOther = pct(has(p.noInvoiceOtherPct) ? p.noInvoiceOtherPct : p.noInvoicePct);
    const noInvRate = has(p.noInvoiceRate) ? Math.min(1, Math.max(0, Number(p.noInvoiceRate) || 0)) : NO_INVOICE_RATE;
    const noInvoiceLost = (s.foodBuy * fr * noInvFood + s.otherBuy * RATE.std * noInvOther) * (1 - noInvRate);
    const buyTax = s.foodBuy * fr + s.otherBuy * RATE.std + appFeeTax - noInvoiceLost;

    // 本則（一般課税）: 売上の税 − 仕入れの税。マイナスは還付。
    const general = salesTaxTotal - buyTax;

    // 簡易課税: 1%の飲食料品の売上の税は、同じ額を仕入れの税として引く（特例）。
    // 8%の時は通常どおり、区分のみなし仕入率をかける。
    const cutRule = fr === RATE.foodCut;
    const deductFood = cutRule ? salesTax.food : salesTax.food * KUBUN[kFood].rate;
    const deduct = deductFood
      + salesTax.eatIn * KUBUN[kEat].rate
      + salesTax.other * KUBUN[kOther].rate
      + salesTax.delivery * KUBUN[kDel].rate;
    const simple = Math.max(0, salesTaxTotal - deduct);

    const base = num(p.baseSales);
    // 免税は、2年前の売上が1,000万円以下で、特定期間も超えていなくて、インボイスに登録していない時だけ。
    // 高額特定資産の3年しばりの間は、本則課税だけ
    const bound = truthy(p.highAsset);
    const canExempt = p.baseSales !== undefined && p.baseSales !== "" && base <= LIMIT.exempt
      && !truthy(p.invoice) && !truthy(p.specifiedOver) && !bound;
    const canSimple = !(p.baseSales !== undefined && p.baseSales !== "" && base > LIMIT.simple) && !bound;

    const options = [
      { key: "general", label: "本則課税（一般課税）", tax: general, allowed: true },
      { key: "simple", label: "簡易課税", tax: simple, allowed: canSimple },
    ];
    // 2割・3割特例: 登録を受けていて、2年前の売上が1,000万円以下の個人だけ（申告書に書くだけで、届出は要らない）
    // 前年1〜6月（特定期間）の売上と給与がどちらも1,000万円を超えて課税になる年は使えない
    const tokureiOk = truthy(p.tokurei) && truthy(p.invoice) && p.baseSales !== undefined && p.baseSales !== "" && base <= LIMIT.exempt
      && !truthy(p.specifiedOver) && !bound;
    const tRate = p.tokureiRate === undefined ? TOKUREI.cut : Number(p.tokureiRate);
    // 1%の食品の売上の税は、2割・3割特例でも全額を差し引ける（法律の第7条）。残りの売上の税に割合をかける。
    const tokureiBase = cutRule ? salesTaxTotal - salesTax.food : salesTaxTotal;
    if (truthy(p.tokurei)) options.push({ key: "tokurei", label: tRate === TOKUREI.now ? "2割特例" : "3割特例", tax: tokureiBase * tRate, allowed: tokureiOk });
    options.push({ key: "exempt", label: "免税事業者", tax: 0, allowed: canExempt });
    const allowed = options.filter((o) => o.allowed);
    const best = allowed.reduce((a, b) => (b.tax < a.tax ? b : a));

    return {
      salesTax, salesTaxTotal, buyTax, appFeeTax, noInvoiceLost, highAsset: bound, deduct, general, simple,
      options, best, canExempt, canSimple, foodRate: fr,
      noInvoiceRate: noInvRate,
      notes: notesFor({ s, general, simple, canExempt, best, noInvoiceLost, bound, noInvRate }),
    };
  }

  /**
   * 今（8%）と引下げ中（1%）を並べる。
   * p.share は、比べる課税期間のうち1%になる月の割合（0〜1、省略時 1）。
   * 令和9年4月1日を含む課税期間は、4月より前が8%のままなので、1年分の金額を月で按分して混ぜる。
   * （売上と仕入れが1年を通して同じ割合で出ると仮定した目安）
   */
  function compare(p) {
    // 比べる課税期間（令和9年4月1日を含む期間）と、その1つ前の期間（「今の納税」）。
    // インボイスの無い仕入れの割合（80%→70%）と高額特定資産の制限は、期間ごと・月ごとに決める
    const pr = p.start && p.end ? { start: String(p.start), end: String(p.end) } : period(p.who, p.endMonth);
    const prev = { start: shiftYear(pr.start, -1), end: dayBefore(pr.start) };
    const rateOr = (r) => (r === null ? NO_INVOICE_RATE : r);
    const nowRate = rateOr(noInvoiceRateAvg(prev.start, prev.end));
    const mixRate = rateOr(noInvoiceRateAvg(pr.start, pr.end, "now"));
    const cutRate = rateOr(noInvoiceRateAvg(pr.start, pr.end, "cut"));
    const boundNow = highAssetBound(p, prev.start, prev.end);
    const boundCut = highAssetBound(p, pr.start, pr.end);
    // 今（8%）の1年は2割特例、比べる課税期間（令和9年分）は8%の月も1%の月も3割特例
    const now = compute(Object.assign({}, p, { foodRate: RATE.foodNow, tokureiRate: TOKUREI.now, noInvoiceRate: nowRate, highAsset: boundNow }));
    const nowMix = compute(Object.assign({}, p, { foodRate: RATE.foodNow, tokureiRate: TOKUREI.cut, noInvoiceRate: mixRate, highAsset: boundCut }));
    // 1%になった時、仕入れ先が食材の値段をどれだけ下げるか（p.foodPass、0〜1、省略時 1）。
    // 1 ＝ 税抜の値段はそのまま（税込は 1.08 → 1.01 に下がる）。0 ＝ 税込の値段が今と同じ（税抜は上がる）。
    const pass = p.foodPass === undefined || p.foodPass === "" ? 1 : Math.min(1, Math.max(0, Number(p.foodPass)));
    const foodBuyNow = num(p.foodBuy);
    const foodBuyCut = foodBuyNow * (1 + RATE.foodNow - (RATE.foodNow - RATE.foodCut) * pass) / (1 + RATE.foodCut);
    const cut = compute(Object.assign({}, p, { foodBuy: foodBuyCut, foodRate: RATE.foodCut, tokureiRate: TOKUREI.cut, noInvoiceRate: cutRate, highAsset: boundCut }));
    const share = p.share === undefined ? 1 : Math.min(1, Math.max(0, Number(p.share) || 0));
    // 食材に払うお金（税込）の増減。この期間のうち1%の月の分だけ（マイナスは安くなる）
    const foodCostChange = share * (foodBuyCut * (1 + RATE.foodCut) - foodBuyNow * (1 + RATE.foodNow));
    // 持ち帰りなどの売上（税込）の増減。税抜の値段はそのまま＝1%分を値下げする前提（この期間）
    const foodSalesCashChange = share * num(p.foodSales) * (RATE.foodCut - RATE.foodNow);
    const keys = cut.options.map((o) => o.key);
    const input = p.current && keys.includes(p.current) ? p.current : "general";
    const pick = (r, k) => r.options.find((o) => o.key === k);
    // 今の方式が条件に合わない（2年前が1,000万円超なのに免税、5,000万円超なのに簡易など）時は、
    // 法律上は本則課税になるので、本則課税を「今」として比べる。
    const currentAllowed = pick(cut, input).allowed;
    const current = currentAllowed ? input : "general";
    const options = cut.options.map((o) => Object.assign({}, o, {
      tax: share * o.tax + (1 - share) * pick(nowMix, o.key).tax,
    }));
    const allowed = options.filter((o) => o.allowed);
    const best = allowed.reduce((a, b) => (b.tax < a.tax ? b : a));
    // 「今の納税」は令和8年分。本人が選んだ今の方式で計算する（令和9年分の条件で使えなくなる方式でも、令和8年分には使っている）。
    // 令和9年分の比較（stayTax・best）だけに、令和9年分の条件をかける
    const nowKey = pick(now, input) ? input : current;
    const nowTax = pick(now, nowKey).tax;
    const stayTax = options.find((o) => o.key === current).tax;
    return {
      now, cut, current, currentInput: input, currentAllowed, share, options, best,
      period: pr, prevPeriod: prev, highAsset: boundCut,
      noInvoiceRate: { now: nowRate, cut: cutRate, mix: mixRate },
      nowKey,                     // 令和8年分の方式（本人が選んだ今の方式）
      nowTax,                     // 今の方式で、今の税率（1年）
      stayTax,                    // 今の方式のまま、比べる課税期間
      bestTax: best.tax,          // 比べる課税期間に一番少ない方式
      bestKey: best.key,
      changeIfStay: stayTax - nowTax,
      foodPass: pass,
      foodBuyCut,                 // 1%の時の食材の仕入れ（税抜・1年分）
      foodCostChange,             // 食材に払うお金（税込）の増減（この期間）
      foodSalesCashChange,        // 持ち帰りなどの売上（税込）の増減（この期間）
      // 手元に残るお金の増減（今と比べて）。店内の値段・持ち帰りの税抜の値段・ほかの経費・売れる量は今と同じと仮定
      handIfStay: foodSalesCashChange - (stayTax - nowTax) - foodCostChange,
      handIfBest: foodSalesCashChange - (best.tax - nowTax) - foodCostChange,
      saveBySwitch: stayTax - best.tax,
      shouldSwitch: best.key !== current && stayTax - best.tax >= 1,
      notes: (currentAllowed ? [] : [input === "exempt"
        ? "現在の条件では免税事業者になれません（2年前や前年前半の売上、インボイスの登録によります）。課税事業者として、本則課税を現在の方式とみなして比較しています。"
        : input === "tokurei"
          ? "このツールで比べる2割・3割特例は、インボイスの登録をきっかけに免税事業者から課税事業者になった個人で、2年前の課税売上高が1,000万円以下の方の分だけです（法人の2割特例の税額は計算していません）。本則課税を現在の方式とみなして比較しています。"
          : "2年前の課税売上高が5,000万円を超えているため、簡易課税はご利用になれません。本則課税を現在の方式とみなして比較しています。"]).concat(notesFor({ s: { food: num(p.foodSales), eatIn: num(p.eatIn), appFee: num(p.appFee) },
        general: options.find((o) => o.key === "general").tax, canExempt: cut.canExempt, best,
        noInvoiceLost: share * cut.noInvoiceLost + (1 - share) * nowMix.noInvoiceLost, bound: boundCut, noInvRate: share * cutRate + (1 - share) * mixRate })),
      full: { bestKey: cut.best.key, bestTax: cut.best.tax, stayTax: pick(cut, current).tax }, // 丸1年が1%の時
    };
  }

  /**
   * 減税前（食料品8%の1年）と比べた、手元に残るお金の増減を2つの課税期間で並べる。
   * p は compare と同じ（p.start・p.end は令和9年4月1日を含む課税期間）。
   * 基準（減税前）は、その1つ前の課税期間を、今の方式・食料品8%で計算した1年（compare の now と同じ）。
   * 各期間は compare で、その期間の1%の月数・インボイスの割合・高額特定資産の制限・仕入れ値の下がり方をかけて出し、
   * 基準との差は「その期間の値 − 基準の値」で直接求める（表示用の丸めた前年比を足し合わせない）。
   * 手元に残る額＝税込の売上 − 税込の仕入れ・経費 − 納める消費税（給与など、この試算に入らない支払いは除く）。
   * 店内の値段・ほかの経費・売れる量は一定、持ち帰りなどは減税分を全額値下げ（compare と同じ前提）。
   */
  function vsBase(p) {
    const pr = p.start && p.end ? { start: String(p.start), end: String(p.end) } : period(p.who, p.endMonth);
    const start2 = dayAfter(pr.end);
    const pr2 = { start: start2, end: dayBefore(shiftYear(start2, 1)) };
    const c1 = compare(Object.assign({}, p, { start: pr.start, end: pr.end, share: cutMonths(pr.start, pr.end) / 12 }));
    // 高額特定資産の決まりは、本則課税の期間に買った時だけかかる（国税庁 No.6502）。1つめの期間に買って、その期間が
    // 本則課税でないなら、次の期間に制限はかからない（2年間の通しの見通しと同じ判定）。1つめより前に買った時は、方式が分からないので制限あり（compare と同じ）
    const acq = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(p.highAssetDate || "")) ? p.highAssetDate + "-01" : null;
    const acqInFirst = truthy(p.highAsset) && acq && pr.start <= acq && acq <= pr.end;
    const c2 = compare(Object.assign({}, p, { start: pr2.start, end: pr2.end, share: cutMonths(pr2.start, pr2.end) / 12 },
      acqInFirst && c1.current !== "general" ? { highAsset: false } : {}));
    const cash = num(p.eatIn) * (1 + RATE.std) + num(p.foodSales) * (1 + RATE.foodNow) + num(p.otherSales) * (1 + RATE.std) + num(p.deliveryFee) * (1 + RATE.std)
      - num(p.foodBuy) * (1 + RATE.foodNow) - num(p.otherBuy) * (1 + RATE.std) - num(p.appFee) * (1 + RATE.std);
    const baseTax = c1.nowTax;
    const base = { start: c1.prevPeriod.start, end: c1.prevPeriod.end, cutMonths: 0, method: c1.nowKey, tax: baseTax, hand: cash - baseTax, vsBase: 0, vsPrev: null };
    const row = (c, prevRow) => {
      const d = c.foodSalesCashChange - c.foodCostChange - (c.stayTax - baseTax);
      return { start: c.period.start, end: c.period.end, cutMonths: Math.round(c.share * 12), method: c.current, tax: c.stayTax,
        hand: cash - baseTax + d, vsBase: d, vsPrev: d - prevRow.vsBase, compare: c };
    };
    const r1 = row(c1, base);
    const r2 = row(c2, r1);
    return { foodPass: c1.foodPass, base, rows: [r1, r2] };
  }

  /** 課税期間のうち、1%の期間（令和9年4月〜令和11年3月）に入る月の数。 */
  function cutMonths(start, end) {
    let y = Number(start.slice(0, 4)), m = Number(start.slice(5, 7));
    const ey = Number(end.slice(0, 4)), em = Number(end.slice(5, 7));
    let n = 0;
    while (y < ey || (y === ey && m <= em)) {
      const ym = y * 100 + m;
      if (ym >= 202704 && ym <= 202903) n++;
      m++; if (m > 12) { m = 1; y++; }
    }
    return n;
  }

  function notesFor({ s, general, simple, canExempt, best, noInvoiceLost, bound, noInvRate }) {
    const n = [];
    if (bound) n.push("税抜1,000万円以上の資産（高額特定資産）を本則課税の期間に取得した後の決まりにより、この期間は簡易課税・免税・2割/3割特例を選べないため、本則課税だけで比べています（国税庁 No.6502）。");
    if (noInvoiceLost > 0) n.push("インボイスの無い相手からの仕入れの税は、本則課税でもこの期間は" + Math.round((noInvRate === undefined ? NO_INVOICE_RATE : noInvRate) * 1000) / 10 + "%しか引けません（1年で約"
      + Math.round(noInvoiceLost).toLocaleString("ja-JP") + "円が引けない分）。割合は仕入れの時期で、令和8年9月まで80%、令和10年9月まで70%、令和12年9月まで50%、令和13年9月まで30%です（国税庁）。"
      + "相手から受け取った請求書などの保存と、帳簿への記載が要ります。1万円未満の仕入れで全額を引ける特例（少額特例）の分は、割合に入れないでください。1つの相手からの仕入れが年1億円（税込）を超える分は、この割合も引けませんが、この計算には入れていません。");
    if (s.appFee > 0) n.push("出前アプリの手数料にかかった消費税（1年で約" + Math.round(s.appFee * RATE.std).toLocaleString("ja-JP")
      + "円）は、本則課税なら差し引けます。簡易課税では、手数料がいくら多くても差し引く額は変わりません。");
    if (general < 0) n.push("本則課税であれば還付（納めた税金が戻ること）となります。還付を受けるには、本則課税で申告していただく必要があります。");
    if (best.key === "exempt") n.push("免税のままでも納税はありません。ただし、取引先が仕入れの税を控除できなくなるため、取引先が事業者の場合は値下げを求められることがあります。");
    if (canExempt && general < 0) n.push(s.food > 0
      ? "免税事業者の方も、課税事業者を選択すれば還付を受けられます（飲食料品を販売されているため、特例により令和9年4月1日を含む期間の中に届出をご提出いただけます）。"
      : "免税事業者の方も、課税事業者を選択すれば還付を受けられます（届出の期限は、その課税期間が始まる前日までです）。");
    if (s.eatIn > 0 && s.food > 0) n.push("店内飲食（10%）と持ち帰り（1%）の差が9%に広がります。値付けやレジの設定も、この機会に見直されることをおすすめします。");
    return n;
  }

  /**
   * 令和9年4月1日を含む課税期間と、特例の届出の期限。
   * @param {"individual"|"corporate"} who
   * @param {number} endMonth 法人の決算月（1〜12）
   */
  function period(who, endMonth) {
    if (who !== "corporate") {
      return { start: "2027-01-01", end: "2027-12-31", deadline: "2027-12-31" };
    }
    const m = Math.min(12, Math.max(1, Math.floor(Number(endMonth) || 3)));
    // 2027-04-01 を含む1年の事業年度: 終わりは 2027-04 以降で最初の m 月末
    const endYear = m >= 4 ? 2027 : 2028;
    const end = lastDay(endYear, m);
    const startDate = new Date(Date.UTC(endYear - 1, m, 1)); // 翌月1日の1年前
    const start = startDate.toISOString().slice(0, 10);
    return { start, end, deadline: end };
  }

  /**
   * 今の方式から一番少ない方式へ移る時に要る届出と期限（目安）。
   * 期限は「令和9年4月1日を含む課税期間」から移る場合。
   * @param {boolean} sellsFood 飲食料品の販売をしているか。届出の特例は販売している事業者だけ（省略時 true）。
   */
  /**
   * 2割・3割特例からの移行の特例: 前の課税期間（令和8年分）に2割特例を実際に使った個人だけ、
   * 令和9年分から簡易課税にする届出を、令和9年分の申告期限まで出せる。当てはまらなければ null。
   * 単年の画面・2年間の見通し・CSV・カレンダーは、どれもこの判定を使う。
   * @param current 令和8年分の申告方式（'tokurei' ＝ 2割特例を使った）
   */
  function simpleDeadlineAfterTokurei(current, who, endMonth) {
    if (current !== "tokurei") return null;
    if (who !== "corporate") return SIMPLE_AFTER_TOKUREI.individual;
    // 法人：前の事業年度に2割特例を使い、令和9年4月1日を含む事業年度から簡易課税にする場合。
    // その事業年度の申告期限（末日の翌日から2か月以内）まで。休日なら次の平日（国税通則法10条2項）。
    // endMonth を渡さない呼び出し（2年間の見通しなど）は、これまでどおり延長なしとして扱う。
    if (endMonth === undefined || endMonth === null || endMonth === "") return null;
    return corporateReturnDeadline(period("corporate", endMonth).end);
  }
  // 法人の消費税の申告期限：課税期間の末日の翌日から2か月以内（消費税法45条）。土日・祝日・12月29日〜1月3日なら次の平日。
  // 国税庁の例：3月決算（令和10年3月期）→ 2028-05-31、12月決算（令和9年12月期）→ 2028-02-29
  const HOLIDAYS = new Set([
    "2027-07-19", "2027-08-11", "2027-09-20", "2027-09-23", "2027-10-11", "2027-11-03", "2027-11-23",
    "2028-01-01", "2028-01-10", "2028-02-11", "2028-02-23", "2028-03-20", "2028-04-29", "2028-05-03", "2028-05-04", "2028-05-05",
  ]);
  function corporateReturnDeadline(end) {
    const y = Number(end.slice(0, 4)), m = Number(end.slice(5, 7));
    let d = new Date(Date.parse(lastDay(m + 2 > 12 ? y + 1 : y, ((m + 1) % 12) + 1) + "T00:00:00Z"));
    for (;;) {
      const iso = d.toISOString().slice(0, 10), md = iso.slice(5), wd = d.getUTCDay();
      if (wd === 0 || wd === 6 || HOLIDAYS.has(iso) || md >= "12-29" || md <= "01-03") { d = new Date(d.getTime() + 86400000); continue; }
      return iso;
    }
  }

  // usedBefore: 令和8年分に実際に使った方式（省略時 current）。今年は条件に合わず本則とみなす時も、
  // 令和8年分に2割特例を使っていれば、簡易課税の届出の期限の延長は残る
  function steps(current, best, who, endMonth, sellsFood, canExempt, usedBefore) {
    const pr = period(who, endMonth);
    const prev = usedBefore || current;
    const food = sellsFood === undefined ? true : !!sellsFood;
    const before = new Date(Date.parse(pr.start + "T00:00:00Z") - 86400000).toISOString().slice(0, 10);
    const noFood = "飲食料品の販売がないため、今回の特例はご利用になれません。変更したい課税期間が始まる前日までにご提出ください。";
    if (best === "tokurei") {
      return { need: false, period: pr, text: "3割特例は、届出は要りません。令和9年分の確定申告書に、3割特例を受ける旨を書くだけです。翌年以降に簡易課税へ移る場合は、3割特例を受けた次の年の申告期限まで届出を出せる特例があります。" };
    }
    if (current === "tokurei" && best === "general") {
      return { need: false, period: pr, text: "本則課税で申告するのに、届出は要りません。2割特例は申告の時に選ぶものなので、令和9年分は本則課税で申告すれば足ります。" };
    }
    if (best === "simple" && simpleDeadlineAfterTokurei(prev, who, endMonth)) {
      const dl = simpleDeadlineAfterTokurei(prev, who, endMonth);
      return { need: true, form: "簡易課税制度選択届出書", deadline: dl, special: true, period: pr,
        text: who === "corporate"
          ? "前の事業年度で2割特例を受けた法人は、この事業年度の申告期限（" + dl + "）までに届出を出せば、この事業年度から簡易課税で申告できます（2割・3割特例からの移行の特例）。申告期限を延ばす特例を受けている法人は、延ばした期限までです。原則として2年間は継続していただく必要があります。"
          : "令和8年分で2割特例を受けた方は、令和9年分の申告期限（令和10年3月31日）までに届出を出せば、令和9年分から簡易課税で申告できます（2割・3割特例からの移行の特例）。原則として2年間は継続していただく必要があります。" };
    }
    if (current === best) {
      // 売上が1,000万円以下の人は、届出をしないと免税になる。課税事業者のままでいるには選択届が要る（国税庁 No.6501）
      if (canExempt && current !== "exempt") {
        const special = food;
        return { need: false, electToStay: true, form: "課税事業者選択届出書（まだ提出していない場合）", deadline: special ? pr.deadline : before, special, period: pr,
          text: "課税事業者選択届出書をすでに提出している場合は、届出は不要です。提出していない場合は、基準期間の売上が1,000万円以下のため、この期間は免税事業者になります（特定期間の判定でも要件を満たし、インボイスの登録がない場合）。課税事業者のまま申告するには、課税事業者選択届出書を" + (special ? "、特例によりこの課税期間の中に" : "、この課税期間が始まる前日までに") + "ご提出ください。" + (special ? "参考事項の欄には「飲食料品特例」とご記入ください。" : "") };
      }
      return { need: false, text: "現在の申告方式のままで、届出は不要です。", period: pr };
    }
    if (best === "general" && current === "simple" && !food) {
      return { need: true, form: "簡易課税制度選択不適用届出書", deadline: before, special: false, period: pr, text: noFood };
    }
    if (best === "general" && current === "exempt" && !food) {
      return { need: true, form: "課税事業者選択届出書", deadline: before, special: false, period: pr, text: noFood };
    }
    if (best === "general" && current === "simple") {
      return { need: true, form: "簡易課税制度選択不適用届出書", deadline: pr.deadline, special: true, period: pr,
        text: "特例により、令和9年4月1日を含む課税期間の中にご提出いただければ、その期間から本則課税となります。簡易課税の2年間の継続義務もかかりません。" };
    }
    if (best === "general" && current === "exempt") {
      return { need: true, form: "課税事業者選択届出書", deadline: pr.deadline, special: true, period: pr,
        text: "特例により、令和9年4月1日を含む課税期間の中にご提出いただければ、その期間から課税事業者となります。原則として2年間は課税事業者のままとなります。" };
    }
    if (best === "simple") {
      return { need: true, form: "簡易課税制度選択届出書", deadline: before, special: false, period: pr,
        text: "簡易課税には今回の特例がありません。適用を受けたい課税期間が始まる前日までにご提出ください。原則として2年間は継続していただく必要があります。" };
    }
    return { need: true, form: null, deadline: null, special: false, period: pr,
      text: "免税事業者に戻る届出は、課税事業者になった理由で異なります。「課税事業者選択届出書」を出している場合は、課税事業者選択不適用届出書を戻りたい課税期間が始まる前日までに（選んでから2年間は出せません）。売上が1,000万円を超えていたために課税事業者になっている場合は、基準期間の売上が1,000万円以下になり、特定期間の判定（売上に代えて給与等の支払額でも可）でも要件を満たせば届出なしで免税となり、「消費税の納税義務者でなくなった旨の届出書」を速やかに提出します。インボイスの登録を受けている場合は、登録の取消しも必要です。" };
  }

  function dayBefore(d) {
    return new Date(Date.parse(d + "T00:00:00Z") - 86400000).toISOString().slice(0, 10);
  }
  function dayAfter(d) {
    return new Date(Date.parse(d + "T00:00:00Z") + 86400000).toISOString().slice(0, 10);
  }
  function shiftYear(d, n) {
    return (Number(d.slice(0, 4)) + n) + d.slice(4);
  }

  function lastDay(y, m) {
    return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  }

  return { NO_INVOICE_STEPS, NO_INVOICE_SOURCE, HIGH_ASSET_SOURCE, noInvoiceRateAt, noInvoiceRateAvg, highAssetLimit, highAssetBound, periodStartOf, RATE, KUBUN, LIMIT, TOKUREI, SIMPLE_AFTER_TOKUREI, simpleDeadlineAfterTokurei, corporateReturnDeadline, PRESETS, CUT_START, CUT_END, PRICE_DISPLAY, NO_INVOICE_RATE, compute, compare, vsBase, period, steps, cutMonths };
});
