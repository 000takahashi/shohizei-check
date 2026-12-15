/*
 * 前年とくらべる見通し（#yoy）の画面。計算は yoy.js（その中は calc.js）だけ。数字はどこにも送らない・保存しない。
 */
(function () {
  'use strict';
  var Y = window.ShohizeiYoy, K = window.CsvKit, U = window.CsvUI;
  var sec = document.getElementById('v-yoy');
  if (!Y || !sec) return;
  var $ = function (id) { return document.getElementById(id); };
  var man = function (n) {
    var a = Math.abs(n);
    var s = a >= 10000 ? (Math.round(a / 1000) / 10).toLocaleString('ja-JP') + '万円' : Math.round(a).toLocaleString('ja-JP') + '円';
    return (n < 0 ? '−' : '') + s;
  };
  var signed = function (n) { return Math.abs(n) < 1 ? '±0円' : (n > 0 ? '+' : '') + man(n); };
  var cls = function (n) { return Math.abs(n) < 1 ? '' : n > 0 ? 'yo-up' : 'yo-down'; };
  // 表のセル：広い画面は「前年 → 見通し」、狭い画面は前年との差だけ（yoy.css が出し分ける）
  var pair = function (a, b) { return '<span class="yo-full">' + man(a) + ' → ' + man(b) + '</span><span class="yo-short">' + signed(b - a) + '</span>'; };
  var ymText = function (ym) { return Number(ym.slice(0, 4)) + '年' + Number(ym.slice(5, 7)) + '月'; };
  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var base = null, input = null, last = null, startChosen = false, methodChosen = false;

  function readInput() { try { return window.ShohizeiInput ? window.ShohizeiInput() : null; } catch (e) { return null; } }

  function fillStarts() {
    var who = input && input.who === 'corporate' ? 'corporate' : 'individual';
    var list = Y.periods(who, input && input.endMonth);
    var keep = $('yoStart').value;
    $('yoStart').innerHTML = list.map(function (p) {
      return '<option value="' + p.start + '">' + ymText(p.start) + '〜' + ymText(p.end) + '（1%の月 ' + p.cutMonths + 'か月）</option>';
    }).join('');
    if (startChosen && list.some(function (p) { return p.start === keep; })) $('yoStart').value = keep;
  }

  function srcText() {
    var el = $('yoSrc');
    el.classList.toggle('none', !base);
    if (!base) { el.textContent = 'まだ前年の数字がありません。帳簿のCSVを読み込むか、試算の画面に1年分の数字を入れてから「試算の画面の1年分を使う」を押してください。'; return; }
    if (base.source === 'csv') {
      var miss = 12 - base.have.length;
      el.textContent = '帳簿のCSVの月ごとの数字（' + ymText(base.from) + '〜' + ymText(base.to) + '）を使っています。同じ月どうしで比べます。' + (miss > 0 ? '帳簿に無い月が' + miss + 'か月あり、その月は0円として扱います。' : '');
    } else {
      el.textContent = '試算の画面の1年分を、12か月に均して使っています（月ごとの波は入っていません）。';
    }
  }

  function render() {
    srcText();
    var cf = Number($('yoCustFood').value), ce = Number($('yoCustEat').value);
    $('yoCustFoodV').textContent = (cf > 0 ? '+' : cf === 0 ? '±' : '') + cf + '%';
    $('yoCustEatV').textContent = (ce > 0 ? '+' : ce === 0 ? '±' : '') + ce + '%';
    if (!base) { $('yoResCard').hidden = true; return; }
    var kubun = {};
    if (input) ['foodKubun', 'eatInKubun', 'otherKubun', 'deliveryKubun'].forEach(function (k) { if (input[k]) kubun[k] = input[k]; });
    var f = Y.forecast(base, {
      start: $('yoStart').value, method: $('yoMethod').value, pricePass: $('yoPrice').value, foodPass: $('yoFoodPass').value,
      custFood: cf, custEat: ce, kubun: kubun,
      noInvoiceFoodPct: input ? input.noInvoiceFoodPct : 0, noInvoiceOtherPct: input ? input.noInvoiceOtherPct : 0,
    });
    last = f;
    var d = f.diff;
    var say = ymText(f.start) + '〜' + ymText(f.end) + 'の1年（食料品が1%の月は' + f.cutMonths + 'か月）を、' + f.methodLabel + 'で前年とくらべました。';
    say += Math.abs(d.keep) < 1 ? '残る額は前年とほぼ同じです。' : '残る額は前年より約' + man(Math.abs(d.keep)) + (d.keep > 0 ? '多くなる' : '少なくなる') + '見通しです。';
    if (f.worst && f.worst.diff.keep <= -1) say += 'いちばん減るのは' + ymText(f.worst.ym) + '（' + signed(f.worst.diff.keep) + '）です。';
    if (f.cutMonths === 0) say += 'この1年には1%の月がありません。';
    $('yoSay').textContent = say;
    var big = function (label, a, b, diff) {
      return '<div><small>' + label + '</small><b class="' + cls(diff) + '">' + signed(diff) + '</b><span>前年 ' + man(a) + ' → 見通し ' + man(b) + '</span></div>';
    };
    $('yoBig').innerHTML = big('売上（税込）', f.total.prev.sales, f.total.next.sales, d.sales)
      + big('消費税（マイナスは還付）', f.total.prev.tax, f.total.next.tax, d.tax).replace('class="' + cls(d.tax) + '"', 'class="' + cls(-d.tax) + '"')
      + big('残る額（給料などは入っていません）', f.total.prev.keep, f.total.next.keep, d.keep);
    $('yoBody').innerHTML = f.rows.map(function (r) {
      return '<tr class="' + (r.noData ? 'nodata' : '') + '"><td>' + ymText(r.ym).replace(/^\d+年/, '<span class="yo-full">$&</span>') + (r.noData ? '<br><small>前年の数字なし</small>' : '') + '</td><td class="' + (r.cut ? 'cut' : '') + '">' + (r.cut ? '1%' : '8%') + '</td>'
        + '<td class="num r">' + pair(r.prev.sales, r.next.sales) + '</td>'
        + '<td class="num r">' + pair(r.prev.tax, r.next.tax) + '</td>'
        + '<td class="num r ' + cls(r.diff.keep) + '"><b>' + signed(r.diff.keep) + '</b></td></tr>';
    }).join('');
    $('yoFoot').innerHTML = '<tr><th>1年</th><td></td><td class="num r">' + pair(f.total.prev.sales, f.total.next.sales) + '</td><td class="num r">' + pair(f.total.prev.tax, f.total.next.tax) + '</td><td class="num r ' + cls(d.keep) + '"><b>' + signed(d.keep) + '</b></td></tr>';
    $('yoOther').textContent = f.other
      ? '同じ数字で' + f.other.label + 'だった場合、見通しの1年の消費税は約' + man(f.other.tax) + 'です（' + f.methodLabel + 'は約' + man(f.total.next.tax) + '）。選べるかどうかと届出の期限は、「申告方式の試算」でお確かめください。'
      : '';
    chart(f);
    $('yoResCard').hidden = false;
  }

  function chart(f) {
    var W = 720, H = 220, L = 84, R = 8, T = 12, B = 28;
    var max = f.rows.reduce(function (m, r) { return Math.max(m, Math.abs(r.diff.keep)); }, 0) || 1;
    var cw = (W - L - R) / 12, mid = T + (H - T - B) / 2, hh = (H - T - B) / 2;
    var out = '<title id="yoChartT">月ごとの、残る額の前年との差</title>';
    f.rows.forEach(function (r, i) {
      var x = L + i * cw;
      if (r.cut) out += '<rect class="cut" x="' + x + '" y="' + T + '" width="' + cw + '" height="' + (H - T - B) + '"/>';
    });
    out += '<line class="axis" x1="' + L + '" x2="' + (W - R) + '" y1="' + mid + '" y2="' + mid + '"/>';
    out += '<text x="' + (L - 6) + '" y="' + (T + 10) + '" text-anchor="end">+' + esc(man(max)) + '</text>';
    out += '<text x="' + (L - 6) + '" y="' + (mid + 4) + '" text-anchor="end">0</text>';
    out += '<text x="' + (L - 6) + '" y="' + (H - B) + '" text-anchor="end">−' + esc(man(max)) + '</text>';
    f.rows.forEach(function (r, i) {
      var v = r.diff.keep, h = Math.abs(v) / max * hh, x = L + i * cw + cw * 0.2;
      if (h >= 0.5) out += '<rect class="' + (v > 0 ? 'bar-up' : 'bar-down') + '" x="' + x + '" y="' + (v > 0 ? mid - h : mid) + '" width="' + (cw * 0.6) + '" height="' + h + '"><title>' + esc(ymText(r.ym) + ' ' + signed(v)) + '</title></rect>';
      out += '<text x="' + (L + i * cw + cw / 2) + '" y="' + (H - 8) + '" text-anchor="middle">' + r.month + '月</text>';
    });
    $('yoChart').innerHTML = out;
  }

  function refresh() {
    input = readInput();
    if (window.ShohizeiYoyBase) base = window.ShohizeiYoyBase;
    fillStarts();
    if (input && !methodChosen) {
      var cur = input.current === 'simple' || input.current === 'exempt' ? input.current : 'general';
      $('yoMethod').value = cur;
      var n = $('yoMethodNote');
      n.hidden = input.current !== 'tokurei';
      n.textContent = '2割・3割特例は、この見通しには入れていません。本則課税か簡易課税をお選びください。';
    }
    if (input && input.foodPass !== undefined && !$('yoFoodPass').dataset.chosen) {
      var fp = String(input.foodPass);
      if (['1', '0.5', '0'].indexOf(fp) >= 0) $('yoFoodPass').value = fp;
    }
    render();
  }

  $('yoUseCalc').addEventListener('click', function () {
    input = readInput();
    if (!input) { $('yoSrc').textContent = '試算の画面に、売上か仕入れの数字が入っていません。先に「申告方式の試算」で1年分の数字を入れてください。'; $('yoSrc').classList.add('none'); return; }
    base = Y.fromAnnual(input);
    window.ShohizeiYoyBase = base;
    render();
  });
  $('yoStart').addEventListener('change', function () { startChosen = true; render(); });
  $('yoMethod').addEventListener('change', function () { methodChosen = true; render(); });
  $('yoFoodPass').addEventListener('change', function () { $('yoFoodPass').dataset.chosen = '1'; render(); });
  ['yoPrice'].forEach(function (id) { $(id).addEventListener('change', render); });
  ['yoCustFood', 'yoCustEat'].forEach(function (id) { $(id).addEventListener('input', render); });
  $('yoCsv').addEventListener('click', function () {
    if (!last || !K || !U) return;
    var today = new Date().toISOString().slice(0, 10);
    U.download('shohizei-check-zennen-' + today + '.csv', K.toCsv(Y.csvRows(last, today)));
  });
  document.addEventListener('shohizei:yoybase', function () { base = window.ShohizeiYoyBase; });
  // 画面が開いた時に、試算の画面の今の数字（区分・方式・決算月）を読み直す
  new MutationObserver(function () { if (!sec.hidden) refresh(); }).observe(sec, { attributes: true, attributeFilter: ['hidden'] });
  if (!sec.hidden) refresh();
})();
