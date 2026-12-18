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
    var loss = pos(p.loss), days = Math.floor(pos(p.days)), guests = pos(p.guests), perGuest = pos(p.perGuest);
    if (!(loss > 0) || !(days > 0)) return { ok: false, reason: !(loss > 0) ? 'noLoss' : 'noDays' };
    if (days > 366) return { ok: false, reason: 'tooManyDays' };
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

  // 1年まるごと1%の時に減る手元のお金（compare の handIfStay を、share 1 で）。
  // 選んだ仕入れ値の下がり方で減らない時は、「下がらない」場合の額を使い、そのことを返す
  function lossFrom(S, args) {
    var a = {}; for (var k in args) a[k] = args[k];
    a.share = 1;
    var c = S.compare(a);
    if (c.handIfStay < -0.5) return { loss: -c.handIfStay, foodPass: c.foodPass, worst: false };
    if (c.foodPass === 0) return { loss: 0, foodPass: 0, worst: true };
    a.foodPass = 0;
    var w = S.compare(a);
    return { loss: w.handIfStay < -0.5 ? -w.handIfStay : 0, foodPass: 0, worst: true };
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
    else if (auto && auto.loss > 0) src.textContent = '上の試算から入れた額です（食料品1%が1年まるごと続く年・'
      + (auto.worst ? '食材の仕入れ値が「下がらない」場合' : '選んだ仕入れ値の下がり方') + '）。ご自分の額に直せます。';
    else src.textContent = 'この条件では、手元に残るお金は減りません。取り戻したい額があれば、欄に入れてください。';
    $('recLoss').placeholder = auto && auto.loss > 0 ? '例 ' + Math.round(auto.loss).toLocaleString('ja-JP') : '例 832000';

    var r = plan({ loss: loss, days: days, guests: guests, perGuest: perGuest });
    var out = $('recOut'); out.textContent = '';
    var p = function (cls, text) { var e = doc.createElement('p'); if (cls) e.className = cls; e.textContent = text; out.appendChild(e); return e; };
    if (!r.ok) {
      p('opt-note', r.reason === 'noLoss' ? '取り戻す額がありません。' : r.reason === 'tooManyDays' ? '営業日数は366日までで入れてください。' : '1年の営業日数を入れてください。');
      return;
    }
    p('rec-head', '1年で' + man(r.loss) + '減る分を取り戻すには、1日あたり約' + yen(r.perDay) + 'の改善が要ります（1か月あたり約' + yen(r.perMonth) + '）。');
    var t = doc.createElement('table'); t.className = 'rec-lines';
    function line(k, v) { var tr = doc.createElement('tr'); var a = doc.createElement('td'); a.textContent = k; var b = doc.createElement('td'); b.className = 'num'; b.textContent = v; tr.appendChild(a); tr.appendChild(b); t.appendChild(tr); }
    if (r.extraGuests !== undefined) line('客数で取り戻すなら', '1日あと' + r.extraGuests + '人');
    if (r.rate !== undefined) line('客数の増え方で見ると', '約' + (Math.round(r.rate * 10) / 10).toLocaleString('ja-JP') + '%増');
    if (r.perGuestUp !== undefined) line('今のお客さまで取り戻すなら', '1人あたり約' + yen(r.perGuestUp) + 'の利益の改善');
    out.appendChild(t);
    p('opt-note', (used.length ? '空の欄は例の数字（' + used.join('・') + '）で計算しています。ご自分のお店の数字に直してください。' : '')
      + '追加の人件費や設備費は出ないとした、割り算だけの目安です。「あと何人」は切り上げています。客数の増え方は、切り上げる前の人数で出しています。');
  }

  function onCalc() {
    var last = root.ShohizeiLast;
    if (!last || !last.args || !root.Shokuhin) { auto = null; draw(); return; }
    try { auto = lossFrom(root.Shokuhin, last.args); } catch (e) { auto = null; }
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
