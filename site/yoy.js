/*
 * 前年とくらべる見通し（月ごと）。画面に依存しない。
 *
 * 前年の月ごとの売上・仕入れ（税抜き）をもとに、食料品が1%になる月（令和9年4月〜令和11年3月）を
 * 入れた1年を、月ごとに前年と並べる。税の計算は calc.js の compute をそのまま使う（ここに税率の式を書き写さない）。
 *
 * お店が自分で動かす数字（計算では当てられないので、本人が入れる）:
 *   pricePass 持ち帰りの値段に、税が下がった分をどれだけ回すか（1＝本体の値段そのままで税込が下がる、0＝税込の値段そのまま）
 *   foodPass  仕入れ先が食材の値段を、税が下がった分だけ下げるか（1・0.5・0。calc.js の compare と同じ意味）
 *   custFood  1%の月の、持ち帰り・出前など食料品の売れる量の増減（%）
 *   custEat   1%の月の、店内飲食の売れる量の増減（%）
 * 仮定（画面にも書く）:
 *   - 量の増減は1%の月だけにかける。それ以外の月は前年と同じ。
 *   - 食材の仕入れは、売れる量（持ち帰りと店内飲食を前年の売上で重みづけ）に合わせて増減する。
 *   - 出前アプリの手数料と配達料は、持ち帰りの量に合わせて増減する。10%の経費・その他の売上は前年と同じ。
 *   - 店内飲食の値段は変えない（10%のまま）。
 *   - 「残る額」は、売上（税込）から、帳簿の課税の仕入れ・経費（税込）と消費税を引いた額。給料・税金など
 *     帳簿で対象外の支出は入っていないので、額そのものより前年との差を見る。
 * 入力も結果も保存しない・どこにも送らない。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./calc.js'));
  else root.ShohizeiYoy = factory(root.Shokuhin);
})(typeof self !== 'undefined' ? self : this, function (S) {
  'use strict';

  var KEYS = ['eatIn', 'foodSales', 'otherSales', 'foodBuy', 'otherBuy', 'appFee', 'deliveryFee'];
  var METHODS = { general: '本則課税', simple: '簡易課税', exempt: '免税事業者' };
  var LIMIT = { pct: 90 }; // 量の増減は ±90% まで

  function num(v) { var n = Number(v); return isFinite(n) && n > 0 ? n : 0; }
  function clamp(v, lo, hi, d) { var n = Number(v); if (v === '' || v === undefined || v === null || !isFinite(n)) return d; return Math.min(hi, Math.max(lo, n)); }
  function ymAdd(ym, k) { var y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7)) - 1 + k; y += Math.floor(m / 12); m = ((m % 12) + 12) % 12; return y + '-' + (m < 9 ? '0' : '') + (m + 1); }
  function isCut(ym) { var v = Number(ym.slice(0, 4)) * 100 + Number(ym.slice(5, 7)); return v >= 202704 && v <= 202903; }
  function empty() { var o = {}; KEYS.forEach(function (k) { o[k] = 0; }); return o; }

  /*
   * 帳簿のCSV（bulk.js の run の結果）から、月ごとの前年の数字を作る。
   * 同じ暦の月が2回以上ある時（13か月以上の帳簿）は、新しい方を使う。
   * 戻り値: { months: { 1..12: {eatIn, foodSales, ...} }, from, to, have: [月], source: 'csv' }
   */
  function fromBulk(res, where10) {
    var out = { months: {}, have: [], source: 'csv', from: '', to: '' };
    var yms = Object.keys((res && res.byMonth) || {}).sort();
    if (!yms.length) return out;
    yms = yms.slice(-12);
    // 新しい12か月の中で、同じ暦の月は新しい方（後に並ぶ方）が上書きする
    yms.forEach(function (ym) {
      var b = res.byMonth[ym], m = Number(ym.slice(5, 7)), o = empty();
      o.foodSales = Math.max(0, b.saleR); o.foodBuy = Math.max(0, b.buyR); o.otherBuy = Math.max(0, b.buyS);
      o[where10 === 'otherSales' ? 'otherSales' : 'eatIn'] = Math.max(0, b.saleS);
      out.months[m] = o;
    });
    out.from = yms[0]; out.to = yms[yms.length - 1];
    out.have = Object.keys(out.months).map(Number).sort(function (a, b) { return a - b; });
    return out;
  }

  /* 試算の画面の1年分の数字を、12か月に均して使う（月ごとの波は入らない）。 */
  function fromAnnual(input) {
    var out = { months: {}, have: [], source: 'annual', from: '', to: '' };
    for (var m = 1; m <= 12; m++) {
      var o = empty();
      KEYS.forEach(function (k) { o[k] = num(input && input[k]) / 12; });
      out.months[m] = o;
      out.have.push(m);
    }
    return out;
  }

  /* 比べる1年の候補（1%の月がある課税期間）。who/endMonth は試算の画面と同じ。 */
  function periods(who, endMonth) {
    var first = S.period(who, endMonth).start.slice(0, 7);
    var list = [];
    for (var i = 0; i < 3; i++) {
      var start = ymAdd(first, 12 * i), end = ymAdd(start, 11);
      list.push({ start: start, end: end, cutMonths: S.cutMonths(start + '-01', end + '-01') });
    }
    return list;
  }

  function taxOf(r, method) {
    if (method === 'exempt') return 0;
    return method === 'simple' ? r.simple : r.general;
  }

  /* 1か月分の、売上（税込）・課税の仕入れと経費（税込）・消費税・残る額。
     ym はその月（インボイスの無い仕入れの税を本則課税で引ける割合を、月から決める） */
  function month(v, rate, kubun, method, noInv, ym) {
    var extra = { foodRate: rate };
    if (noInv && S.noInvoiceRateAt) {
      extra.noInvoiceFoodPct = noInv.food; extra.noInvoiceOtherPct = noInv.other;
      extra.noInvoiceRate = S.noInvoiceRateAt(Number(ym.slice(0, 4)) * 100 + Number(ym.slice(5, 7)));
    }
    var r = S.compute(Object.assign({}, v, kubun, extra));
    var sales = v.eatIn * (1 + S.RATE.std) + v.foodSales * (1 + rate) + v.otherSales * (1 + S.RATE.std) + v.deliveryFee * (1 + S.RATE.std);
    var costs = v.foodBuy * (1 + rate) + v.otherBuy * (1 + S.RATE.std) + v.appFee * (1 + S.RATE.std);
    var tax = taxOf(r, method);
    return { sales: sales, salesEx: v.eatIn + v.foodSales + v.otherSales + v.deliveryFee, costs: costs, tax: tax, keep: sales - costs - tax, general: r.general, simple: r.simple };
  }

  /*
   * base = fromBulk / fromAnnual の戻り値
   * opt = { start: 'YYYY-MM', method, pricePass, foodPass, custFood, custEat, kubun: { foodKubun, eatInKubun, otherKubun, deliveryKubun },
   *         noInvoiceFoodPct, noInvoiceOtherPct（インボイスが無い相手からの仕入れの割合・%。試算の画面と同じ） }
   */
  function forecast(base, opt) {
    opt = opt || {};
    var method = METHODS[opt.method] ? opt.method : 'general';
    var pricePass = clamp(opt.pricePass, 0, 1, 1);
    var foodPass = clamp(opt.foodPass, 0, 1, 1);
    var custFood = clamp(opt.custFood, -LIMIT.pct, LIMIT.pct, 0) / 100;
    var custEat = clamp(opt.custEat, -LIMIT.pct, LIMIT.pct, 0) / 100;
    var kubun = {};
    ['foodKubun', 'eatInKubun', 'otherKubun', 'deliveryKubun'].forEach(function (k) { if (opt.kubun && opt.kubun[k]) kubun[k] = Number(opt.kubun[k]); });
    var start = /^\d{4}-\d{2}$/.test(opt.start || '') ? opt.start : '2027-01';
    var nf = clamp(opt.noInvoiceFoodPct, 0, 100, 0), no = clamp(opt.noInvoiceOtherPct, 0, 100, 0);
    var noInv = nf > 0 || no > 0 ? { food: nf, other: no } : null;
    var R = S.RATE;
    // 税抜きの値段の倍率（税込が 1.08 → 1.01 に動く分のうち、pass だけをお客様・お店に返す）
    var priceK = (1 + R.foodNow - (R.foodNow - R.foodCut) * pricePass) / (1 + R.foodCut);
    var buyK = (1 + R.foodNow - (R.foodNow - R.foodCut) * foodPass) / (1 + R.foodCut);

    var rows = [], missing = [];
    var tot = { prev: { sales: 0, costs: 0, tax: 0, keep: 0, general: 0, simple: 0 }, next: { sales: 0, costs: 0, tax: 0, keep: 0, general: 0, simple: 0 } };
    for (var i = 0; i < 12; i++) {
      var ym = ymAdd(start, i), m = Number(ym.slice(5, 7));
      var p = base && base.months && base.months[m];
      if (!p) { missing.push(m); p = empty(); }
      var prevV = {}; KEYS.forEach(function (k) { prevV[k] = num(p[k]); });
      var cut = isCut(ym);
      var nextV = Object.assign({}, prevV);
      if (cut) {
        var food = prevV.foodSales, eat = prevV.eatIn;
        var vol = food + eat > 0 ? (food * (1 + custFood) + eat * (1 + custEat)) / (food + eat) : 1;
        nextV.foodSales = food * (1 + custFood) * priceK;
        nextV.eatIn = eat * (1 + custEat);
        nextV.foodBuy = prevV.foodBuy * vol * buyK;
        nextV.appFee = prevV.appFee * (1 + custFood);
        nextV.deliveryFee = prevV.deliveryFee * (1 + custFood);
      }
      var a = month(prevV, R.foodNow, kubun, method, noInv, ymAdd(ym, -12));
      var b = month(nextV, cut ? R.foodCut : R.foodNow, kubun, method, noInv, ym);
      ['sales', 'costs', 'tax', 'keep', 'general', 'simple'].forEach(function (k) { tot.prev[k] += a[k]; tot.next[k] += b[k]; });
      rows.push({ ym: ym, month: m, cut: cut, noData: !base || !base.months || !base.months[m], prev: a, next: b, diff: { sales: b.sales - a.sales, tax: b.tax - a.tax, keep: b.keep - a.keep } });
    }
    var other = method === 'general' ? 'simple' : method === 'simple' ? 'general' : null;
    return {
      start: start, end: ymAdd(start, 11), method: method, methodLabel: METHODS[method],
      cutMonths: rows.filter(function (r) { return r.cut; }).length,
      pricePass: pricePass, foodPass: foodPass, custFood: custFood * 100, custEat: custEat * 100,
      rows: rows, missing: missing, source: base ? base.source : '',
      total: tot,
      diff: { sales: tot.next.sales - tot.prev.sales, tax: tot.next.tax - tot.prev.tax, keep: tot.next.keep - tot.prev.keep },
      // 同じ数字で、もう一方の方式（本則⇔簡易）だった時の消費税（比べる1年）。届出の期限や条件はここでは見ない
      other: other ? { method: other, label: METHODS[other], tax: tot.next[other] } : null,
      worst: rows.reduce(function (w, r) { return !w || r.diff.keep < w.diff.keep ? r : w; }, null),
    };
  }

  /* CSV に並べる行（csvkit の toCsv に渡す） */
  function csvRows(f, today) {
    var y = function (n) { return Math.round(n); };
    var out = [['消費税1%チェッカー 前年とくらべる見通し（目安・法案が成立した場合）', '作成日 ' + (today || '')]];
    out.push(['申告方式', f.methodLabel, '持ち帰りの値段に回す割合', Math.round(f.pricePass * 100) + '%', '仕入れ先の値下げ', Math.round(f.foodPass * 100) + '%', '持ち帰りの量', f.custFood + '%', '店内飲食の量', f.custEat + '%']);
    out.push([]);
    out.push(['月', '食料品の税率', '前年の売上（税込）', '見通しの売上（税込）', '前年の消費税', '見通しの消費税', '前年の残る額', '見通しの残る額', '残る額の差']);
    f.rows.forEach(function (r) {
      out.push([r.ym.replace('-', '年') + '月', r.cut ? '1%' : '8%', y(r.prev.sales), y(r.next.sales), y(r.prev.tax), y(r.next.tax), y(r.prev.keep), y(r.next.keep), y(r.diff.keep)]);
    });
    out.push(['合計', '', y(f.total.prev.sales), y(f.total.next.sales), y(f.total.prev.tax), y(f.total.next.tax), y(f.total.prev.keep), y(f.total.next.keep), y(f.diff.keep)]);
    out.push([]);
    out.push(['残る額：売上（税込）から、帳簿の課税の仕入れ・経費（税込）と消費税を引いた額です。給料・税金など対象外の支出は入っていません。量の増減は1%の月だけにかけています。結果は目安です。']);
    return out;
  }

  return { KEYS: KEYS, METHODS: METHODS, LIMIT: LIMIT, fromBulk: fromBulk, fromAnnual: fromAnnual, periods: periods, forecast: forecast, csvRows: csvRows, isCut: isCut, ymAdd: ymAdd };
});
