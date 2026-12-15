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
 *   - もとにする数字（帳簿の月）が8%の時の物なら、比べる月・前年の月のうち1%の月に値段と量の変化をかける。
 *     もとの数字がすでに1%の月の物なら重ねてかけず、8%の月に戻す時は、変化の前に戻したと見る（transform）。
 *     前年の月の税率も、その月が1%の期間かどうかで決める（令和10年・11年の前年は1%の月がある）。
 *   - 試算の画面の1年分は、8%の時の数字として扱う。
 *   - 返品・値引きが上回ってマイナスになった月は、マイナスのまま計算する（month）。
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
  function sv(v) { var n = Number(v); return isFinite(n) ? n : 0; } // マイナスも残す（返品の月）
  function clamp(v, lo, hi, d) { var n = Number(v); if (v === '' || v === undefined || v === null || !isFinite(n)) return d; return Math.min(hi, Math.max(lo, n)); }
  function ymAdd(ym, k) { var y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7)) - 1 + k; y += Math.floor(m / 12); m = ((m % 12) + 12) % 12; return y + '-' + (m < 9 ? '0' : '') + (m + 1); }
  function isCut(ym) { var v = Number(ym.slice(0, 4)) * 100 + Number(ym.slice(5, 7)); return v >= 202704 && v <= 202903; }
  function empty() { var o = {}; KEYS.forEach(function (k) { o[k] = 0; }); return o; }

  /*
   * 帳簿のCSV（bulk.js の run の結果）から、月ごとの前年の数字を作る。
   * 使うのは、いちばん新しい月までの12か月だけ（それより古い月は、欠けた月の代わりにしない）。
   * 返品・値引きが上回った月はマイナスのまま残す（neg に並べる）。
   * 戻り値: { months: { 1..12: {eatIn, foodSales, ...} }, yms: { 1..12: 'YYYY-MM' }, from, to,
   *          have: [月], lack: ['YYYY-MM'], neg: ['YYYY-MM'], old: 使わなかった古い月の数, source: 'csv' }
   */
  function fromBulk(res, where10) {
    var out = { months: {}, yms: {}, have: [], lack: [], neg: [], odd: [], old: 0, source: 'csv', from: '', to: '' };
    var all = Object.keys((res && res.byMonth) || {}).filter(function (ym) { return /^\d{4}-\d{2}$/.test(ym); }).sort();
    if (!all.length) return out;
    var latest = all[all.length - 1], earliest = ymAdd(latest, -11);
    var yms = all.filter(function (ym) { return ym >= earliest && ym <= latest; });
    out.old = all.length - yms.length;
    yms.forEach(function (ym) {
      var b = res.byMonth[ym], m = Number(ym.slice(5, 7)), o = empty();
      o.foodSales = sv(b.saleR); o.foodBuy = sv(b.buyR); o.otherBuy = sv(b.buyS);
      o[where10 === 'otherSales' ? 'otherSales' : 'eatIn'] = sv(b.saleS);
      if (KEYS.some(function (k) { return o[k] < 0; })) out.neg.push(ym);
      out.months[m] = o;
      out.yms[m] = ym;
      if (res.rateOdd && res.rateOdd[ym]) out.odd.push(ym);
    });
    for (var i = 0; i < 12; i++) { var ym = ymAdd(earliest, i); if (!out.yms[Number(ym.slice(5, 7))]) out.lack.push(ym); }
    out.from = earliest; out.to = latest;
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
     ym はその月（インボイスの無い仕入れの税を本則課税で引ける割合を、月から決める）。
     マイナス（返品・値引きが上回った月）は、compute がマイナスを0にするため、
     プラスの分とマイナスの分を別々に計算して差し引く（税額はどちらも同じ式で、向きだけ逆）。 */
  function month(v, rate, kubun, method, noInv, ym) {
    var extra = { foodRate: rate };
    if (noInv && S.noInvoiceRateAt) {
      extra.noInvoiceFoodPct = noInv.food; extra.noInvoiceOtherPct = noInv.other;
      extra.noInvoiceRate = S.noInvoiceRateAt(Number(ym.slice(0, 4)) * 100 + Number(ym.slice(5, 7)));
    }
    var pos = {}, neg = {}, hasNeg = false;
    KEYS.forEach(function (k) { pos[k] = v[k] > 0 ? v[k] : 0; neg[k] = v[k] < 0 ? -v[k] : 0; if (v[k] < 0) hasNeg = true; });
    var r = S.compute(Object.assign({}, pos, kubun, extra));
    if (hasNeg) {
      var rn = S.compute(Object.assign({}, neg, kubun, extra));
      r = { general: r.general - rn.general, simple: r.simple - rn.simple };
    }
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

    var cf1 = 1 + custFood, ce1 = 1 + custEat;
    // もとの数字（8%か1%の時の物）を、比べたい月の税率の時の数字に直す
    function transform(v, fromCut, toCut) {
      var o = Object.assign({}, v);
      if (fromCut === toCut) return o;
      if (toCut) {
        // 8% → 1%：値段と量の変化をかける
        // 食材の仕入れの量の重みは、プラスの売上だけで決める（返品が上回った月で重みが崩れないように）
        var f = v.foodSales, e = v.eatIn, wf = Math.max(0, f), we = Math.max(0, e);
        var vol = wf + we > 0 ? (wf * cf1 + we * ce1) / (wf + we) : 1;
        o.foodSales = f * cf1 * priceK; o.eatIn = e * ce1;
        o.foodBuy = v.foodBuy * vol * buyK;
        o.appFee = v.appFee * cf1; o.deliveryFee = v.deliveryFee * cf1;
      } else {
        // 1% → 8%：値段と量が、1%になる前に戻ったと見る
        var f0 = v.foodSales / cf1 / priceK, e0 = v.eatIn / ce1, wf0 = Math.max(0, f0), we0 = Math.max(0, e0);
        var vol0 = wf0 + we0 > 0 ? (wf0 * cf1 + we0 * ce1) / (wf0 + we0) : 1;
        o.foodSales = f0; o.eatIn = e0;
        o.foodBuy = v.foodBuy / vol0 / buyK;
        o.appFee = v.appFee / cf1; o.deliveryFee = v.deliveryFee / cf1;
      }
      return o;
    }

    var rows = [], missing = [];
    var tot = { prev: { sales: 0, costs: 0, tax: 0, keep: 0, general: 0, simple: 0 }, next: { sales: 0, costs: 0, tax: 0, keep: 0, general: 0, simple: 0 } };
    for (var i = 0; i < 12; i++) {
      var ym = ymAdd(start, i), m = Number(ym.slice(5, 7));
      var p = base && base.months && base.months[m];
      if (!p) { missing.push(m); p = empty(); }
      var baseV = {}; KEYS.forEach(function (k) { baseV[k] = sv(p[k]); });
      // もとの数字がどちらの税率の時の物か（帳簿ならその月、試算の画面の1年分は8%の時）
      var baseYm = base && base.yms && base.yms[m];
      var baseCut = baseYm ? isCut(baseYm) : false;
      var pym = ymAdd(ym, -12), prevCut = isCut(pym), cut = isCut(ym);
      var prevV = transform(baseV, baseCut, prevCut);
      var nextV = transform(baseV, baseCut, cut);
      var a = month(prevV, prevCut ? R.foodCut : R.foodNow, kubun, method, noInv, pym);
      var b = month(nextV, cut ? R.foodCut : R.foodNow, kubun, method, noInv, ym);
      ['sales', 'costs', 'tax', 'keep', 'general', 'simple'].forEach(function (k) { tot.prev[k] += a[k]; tot.next[k] += b[k]; });
      rows.push({ ym: ym, month: m, cut: cut, prevCut: prevCut, noData: !base || !base.months || !base.months[m], prev: a, next: b, diff: { sales: b.sales - a.sales, tax: b.tax - a.tax, keep: b.keep - a.keep } });
    }
    var other = method === 'general' ? 'simple' : method === 'simple' ? 'general' : null;
    return {
      start: start, end: ymAdd(start, 11), method: method, methodLabel: METHODS[method],
      cutMonths: rows.filter(function (r) { return r.cut; }).length,
      prevCutMonths: rows.filter(function (r) { return r.prevCut; }).length,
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
    var out = [['消費税1%チェッカー 前年とくらべる見通し（試算・目安）', '作成日 ' + (today || '')]];
    out.push(['申告方式', f.methodLabel, '持ち帰りの値段に回す割合', Math.round(f.pricePass * 100) + '%', '仕入れ先の値下げ', Math.round(f.foodPass * 100) + '%', '持ち帰りの量', f.custFood + '%', '店内飲食の量', f.custEat + '%']);
    out.push([]);
    out.push(['月', '前年の食料品の税率', '食料品の税率', '前年の売上（税込）', '見通しの売上（税込）', '前年の消費税', '見通しの消費税', '前年の残る額', '見通しの残る額', '残る額の差']);
    f.rows.forEach(function (r) {
      out.push([r.ym.replace('-', '年') + '月', r.prevCut ? '1%' : '8%', r.cut ? '1%' : '8%', y(r.prev.sales), y(r.next.sales), y(r.prev.tax), y(r.next.tax), y(r.prev.keep), y(r.next.keep), y(r.diff.keep)]);
    });
    out.push(['合計', '', '', y(f.total.prev.sales), y(f.total.next.sales), y(f.total.prev.tax), y(f.total.next.tax), y(f.total.prev.keep), y(f.total.next.keep), y(f.diff.keep)]);
    out.push([]);
    out.push(['残る額：売上（税込）から、帳簿の課税の仕入れ・経費（税込）と消費税を引いた額です。給料・税金など対象外の支出は入っていません。値段と量の変化は、もとの数字が8%の時の物で、比べる月や前年の月が1%の時にかけています。月ごとの消費税は、各月の取引に対応する税額で、実際の納付・還付の時期とは異なります。結果は目安です。']);
    return out;
  }

  return { KEYS: KEYS, METHODS: METHODS, LIMIT: LIMIT, fromBulk: fromBulk, fromAnnual: fromAnnual, periods: periods, forecast: forecast, csvRows: csvRows, isCut: isCut, ymAdd: ymAdd };
});
