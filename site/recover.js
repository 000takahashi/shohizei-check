/*
 * 減ったお金を取り戻すには？（消費税1%チェッカー・2026-12-18）
 *
 * 「食材の仕入れ値が下がらなかったら」で出た、1年で減る手元のお金を、毎日の商売の数字に置き換える。
 * - 1日あたり・1か月あたりに、いくら取り戻せばよいか
 * - 客数で取り戻すなら、1日あと何人か（1人増えると残る金額で割り、切り上げ）
 * - 今の客数の何%増しか、今のお客さま1人あたり何円の利益の改善か（客数を入れた時だけ）
 * 前提（画面にも書く）：追加の人件費・設備費は出ない、毎日同じだけ取り戻す、税の式は使わない（割り算だけ）。
 * 減る額は calc.js の compare（1%が丸1年の期間・share 1）の handIfStay をそのまま使う。数字を作り変えない。
 * 入力はどこにも送らない・保存しない。
 */
(function (root) {
  'use strict';

  // 空の欄は、この例の数字で計算する（画面に「例で計算中」と出す）
  var EXAMPLE = { days: 300, guests: 100, perGuest: 600 };

  function pos(x) { var v = Number(x); return isFinite(v) && v > 0 ? v : 0; }

  // ---- 計算だけ（画面に依存しない・テストで固定） ----
  // loss: 1年で減る額（円・プラス）。days: 1年の営業日数。guests: 1日の平均客数（0なら客数の行は出さない）。
  // perGuest: お客さまが1人増えた時、食材費などを引いて残る金額（円）
  function plan(p) {
    var loss = pos(p.loss), days = pos(p.days), guests = pos(p.guests), perGuest = pos(p.perGuest);
    if (!(loss > 0)) return { ok: false, reason: 'noLoss' };
    if (!(days >= 1 && days <= 366 && Math.floor(days) === days)) return { ok: false, reason: 'badDays' }; // 1〜366の整数だけ
    var perDay = loss / days;
    var out = { ok: true, loss: loss, days: days, perDay: perDay, perMonth: loss / 12 };
    if (perGuest > 0) {
      out.extraRaw = perDay / perGuest;
      out.extraGuests = Math.ceil(out.extraRaw - 1e-9);
    }
    if (guests > 0) {
      out.guests = guests;
      out.perGuestUp = perDay / guests; // 今のお客さま1人あたりの利益の改善
      if (out.extraRaw !== undefined) out.rate = out.extraRaw / guests * 100; // 客数の増加率（%）
    }
    return out;
  }

  // 1%が丸1年（12か月）続く課税期間で減る手元のお金。上の「減税前と比べた」表（calc.js の vsBase）と同じ行を使う
  // （インボイスの無い仕入れの控除の割合や、高額特定資産の制限がその期間で変わる分もそのまま入る）。
  // 選んだ仕入れ値の下がり方で減らない時は、同じ期間を「下がらない」場合で計算し直し、そのことを返す
  function lossFrom(S, args) {
    function pick(a) {
      var yv = S.vsBase(a);
      var i = -1;
      yv.rows.forEach(function (r, k) { if (i < 0 && r.cutMonths === 12) i = k; });
      if (i < 0) i = yv.rows.length - 1; // 念のため（今の決まりでは2つめは必ず12か月）
      return { row: yv.rows[i], index: i, foodPass: yv.foodPass };
    }
    var a = {}; for (var k in args) a[k] = args[k];
    var got = pick(a);
    var base = { start: got.row.start, end: got.row.end, cutMonths: got.row.cutMonths };
    if (got.row.vsBase < -0.5) return Object.assign(base, { loss: -got.row.vsBase, foodPass: got.foodPass, worst: false });
    if (got.foodPass === 0) return Object.assign(base, { loss: 0, foodPass: 0, worst: false });
    a.foodPass = 0;
    var w = pick(a).row;
    return Object.assign(base, { loss: w.vsBase < -0.5 ? -w.vsBase : 0, foodPass: 0, worst: true });
  }

  var api = { EXAMPLE: EXAMPLE, plan: plan, lossFrom: lossFrom };
  if (typeof module === 'object' && module.exports) { module.exports = api; return; }
  root.ShohizeiRecover = api;

  // ---- ここから画面 ----
  var doc = root.document;
  if (!doc) return;
  function $(id) { return doc.getElementById(id); }
  var yen = function (n) { return Math.round(n).toLocaleString('ja-JP') + '円'; };
  var man = function (n) { var x = Math.round(n / 1000) / 10; return x.toLocaleString('ja-JP', { maximumFractionDigits: 1 }) + '万円'; };
  var auto = null; // 試算から入れた額
  // 課税期間の呼び名（上の表と同じ）。個人は「2028年分」、法人は実際の期間
  function periodName(a) {
    if (!a || !a.start) return '';
    if (a.who !== 'corporate') return a.start.slice(0, 4) + '年分';
    var f = function (d) { return Number(d.slice(0, 4)) + '年' + Number(d.slice(5, 7)) + '月'; };
    return f(a.start) + '〜' + f(a.end);
  }

  function val(id) { var el = $(id); return el && el.value !== '' ? Number(el.value) : null; }

  function draw() {
    var box = $('recoverBox'); if (!box) return;
    var lossIn = val('recLoss');
    var used = [];
    var days = val('recDays'); if (days === null) { days = EXAMPLE.days; used.push('営業日数' + EXAMPLE.days + '日'); }
    var guests = val('recGuests'); if (guests === null) { guests = EXAMPLE.guests; used.push('1日の客数' + EXAMPLE.guests + '人'); }
    var perGuest = val('recPerGuest'); if (perGuest === null) { perGuest = EXAMPLE.perGuest; used.push('1人増えると残る金額' + EXAMPLE.perGuest + '円'); }
    var loss = lossIn !== null ? lossIn : (auto ? auto.loss : 0);
    var src = $('recLossSrc');
    if (lossIn !== null) src.textContent = 'ご自分で入れた額で計算しています。欄を空にすると、上の試算の額に戻ります。';
    else if (auto && auto.loss > 0) src.textContent = '上の表の' + periodName(auto) + '（食料品1%が1年まるごと続く期間）の「減税前との差」です（'
      + (auto.worst ? '食材の仕入れ値が「下がらない」場合' : '選んだ仕入れ値の下がり方') + '）。ご自分の額に直せます。';
    else src.textContent = 'この条件では、手元に残るお金は減りません。取り戻したい額があれば、欄に入れてください。';
    $('recLoss').placeholder = auto && auto.loss > 0 ? '例 ' + Math.round(auto.loss).toLocaleString('ja-JP') : '例 832000';

    var r = plan({ loss: loss, days: days, guests: guests, perGuest: perGuest });
    var out = $('recOut'); out.textContent = '';
    var p = function (cls, text) { var e = doc.createElement('p'); if (cls) e.className = cls; e.textContent = text; out.appendChild(e); return e; };
    if (!r.ok) {
      p('opt-note', r.reason === 'noLoss' ? '取り戻す額がありません。' : '営業日数は1〜366の整数で入れてください。');
      return;
    }
    // 選んだ条件では減らないのに、「下がらない」場合の額で計算している時は、結果の前にはっきり出す
    if (lossIn === null && auto && auto.worst) p('rec-warn', '今選んでいる条件では、手元のお金は減りません。以下は、仮に仕入れ値がまったく下がらなかった場合の試算です。');
    // 空の欄があれば、例の数字で計算中であることを結果の前にも出す
    if (used.length) p('rec-example', '例の数字で計算中（' + used.join('・') + '）');
    p('rec-head', '1年で' + man(r.loss) + '減る分を取り戻すには、1日あたり約' + yen(r.perDay) + 'の改善が要ります（1か月あたり約' + yen(r.perMonth) + '）。');
    var t = doc.createElement('table'); t.className = 'rec-lines';
    function line(k, v) { var tr = doc.createElement('tr'); var a = doc.createElement('td'); a.textContent = k; var b = doc.createElement('td'); b.className = 'num'; b.textContent = v; tr.appendChild(a); tr.appendChild(b); t.appendChild(tr); }
    if (r.extraGuests !== undefined) line('客数で取り戻すなら', '1日あと' + r.extraGuests + '人');
    if (r.rate !== undefined) line('客数の増え方で見ると', '約' + (Math.round(r.rate * 10) / 10).toLocaleString('ja-JP') + '%増');
    if (r.perGuestUp !== undefined) line('今のお客さまで取り戻すなら', '1人あたり約' + yen(r.perGuestUp) + 'の利益の改善');
    out.appendChild(t);
    p('opt-note', (used.length ? '空の欄は例の数字で計算しています。ご自分のお店の数字に直してください。' : '')
      + '追加の人件費や設備費は出ないとした、割り算だけの目安です。「あと何人」は切り上げています。客数の増え方は、切り上げる前の人数で出しています。');
  }

  function onCalc() {
    var last = root.ShohizeiLast;
    if (!last || !last.args || !root.Shokuhin) { auto = null; draw(); return; }
    try { auto = lossFrom(root.Shokuhin, last.args); auto.who = last.args.who; } catch (e) { auto = null; }
    draw();
  }

  function init() {
    if (!$('recoverBox')) return;
    ['recLoss', 'recDays', 'recGuests', 'recPerGuest'].forEach(function (id) { $(id).addEventListener('input', draw); });
    try { if (new URLSearchParams(root.location.search).get('recover') === '1') $('recoverBox').open = true; } catch (e) {}
    doc.addEventListener('shohizei:calc', onCalc);
    onCalc();
  }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', init); else init();
})(typeof self !== 'undefined' ? self : this);
