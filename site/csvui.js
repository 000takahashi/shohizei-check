/*
 * CSV 読み込みの画面の部品（3サイト共通）
 * ファイルを選ぶ・落とす・貼り付ける、列の当てはめ、ダウンロード、コピー。
 * 読んだ中身はこのページの中だけで使い、どこにも送らない（通信をしない）。
 */
(function (root) {
  'use strict';
  var K = root.CsvKit;

  function esc(s) {
    return String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function mb(b) { return Math.round(b / 1048576) + 'MB'; }
  function rowsText(n) { return n >= 10000 && n % 10000 === 0 ? (n / 10000) + '万行' : n.toLocaleString('ja-JP') + '行'; }

  /*
   * 読み込める大きさを決める。全部無料の間・無料開放の間と、期限内のパスをお持ちの間は広い上限。
   * 読むのはこの端末の中だけなので、パスは印の期限だけを見る（本物かどうかの確かめは各画面の役目）。
   */
  var wideRows = 0; // 画面ごとの広い上限の行数（0 は CsvKit の既定）
  /*
   * 広い上限は、全部無料の間か、本物と確かめたパスをお持ちの間だけ（2026-12-03 高橋さんの決定）。
   * 確かめ方：パスの印を /api/v1/pass/check に送り、本物で期限の内なら、このタブの間だけ覚える
   * （sessionStorage の「<パスの置き場所>_ok」）。送るのはパスの印だけで、表の中身は送らない。
   */
  var passState = {}; // passKey → { state: 'checking' | 'fail' | '', ok: 確かめたパス, at: 最後に確かめに行った時刻, wait: 結果を待つ処理 }（このページを開いている間だけ）
  var RETRY_MS = 15000; // 確かめられなかった時、次に確かめに行くまでの間（何度も通信しないように）
  function ps(passKey) { return passState[passKey] || (passState[passKey] = { state: '', ok: '', at: 0 }); }
  function passToken(passKey) {
    try {
      var t = localStorage.getItem(passKey) || '', m = /^v1\.(\d{1,12})\./.exec(t);
      return m && Number(m[1]) * 1000 > Date.now() ? t : '';
    } catch (e) { return ''; }
  }
  // 確かめた結果は、ページの中にも覚える（タブに保存できない設定でも、確かめ直しを繰り返さない）
  function passVerified(passKey, token) {
    if (!token) return false;
    if (ps(passKey).ok === token) return true;
    try { return sessionStorage.getItem(passKey + '_ok') === token; } catch (e) { return false; }
  }
  // done(ok) は必ず1回呼ぶ（確かめ済み・確かめ中・すぐには確かめ直さない間も）。
  // 同じページのほかの処理（販売先の比較など）もこれを使えば、確かめの通信は1回で済み、結果も同じになる
  function checkPass(passKey, done) {
    var token = passToken(passKey), st = ps(passKey);
    if (!token) { if (done) done(false); return; }
    if (passVerified(passKey, token)) { if (done) done(true); return; }
    if (typeof fetch !== 'function') { if (done) done(false); return; }
    if (st.state === 'fail' && Date.now() - st.at < RETRY_MS) { if (done) done(false); return; }
    st.wait = st.wait || [];
    if (done) st.wait.push(done);
    if (st.state === 'checking') return;
    st.state = 'checking'; st.at = Date.now();
    function finish(ok) {
      st.state = ok ? '' : 'fail';
      if (ok) { st.ok = token; try { sessionStorage.setItem(passKey + '_ok', token); } catch (e) {} }
      var w = st.wait; st.wait = [];
      w.forEach(function (fn) { try { fn(ok); } catch (e) {} });
    }
    fetch('/api/v1/pass/check', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: '{}' })
      .then(function (res) { return res.json().catch(function () { return {}; }).then(function (d) { return res.status === 200 && d && d.ok === true; }); })
      .then(finish, function () { finish(false); });
  }
  // パスはあるが、まだ確かめていない時の様子: 'checking'（確かめている途中）| 'fail'（確かめられなかった）| ''
  function passPending(passKey) {
    var token = passKey ? passToken(passKey) : '';
    if (!token || passVerified(passKey, token)) return '';
    return ps(passKey).state || 'checking';
  }
  function applyLimits(passKey, rows) {
    if (rows !== undefined) wideRows = rows;
    var S = root.ShopInfo, wide = !!(S && S.freeOpen && S.freeOpen());
    if (!wide && passKey) wide = passVerified(passKey, passToken(passKey));
    K.setWide(wide, wideRows);
    return K.limits();
  }
  function limitText() {
    var L = K.limits();
    var s = '1回に読み込めるのは、' + rowsText(L.rows) + '・' + mb(L.bytes) + 'までです。';
    var W = K.wideFor(wideRows);
    if (!L.wide) s += 'パスをお持ちの間は、' + rowsText(W.rows) + '・' + mb(W.bytes) + 'まで広がります。';
    return s + 'それより大きい表は、期間などで分けて読み込んでください。';
  }

  // 表の読み方で気をつけた所を、利用者向けの文にする（read は CsvKit.table の read）
  // 文字の大きさ（ファイルにした時の UTF-8 のバイト数）。日本語は1文字3バイトなので、文字の数では数えない
  function byteSize(t) {
    t = String(t || '');
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(t).length;
    var n = 0;
    for (var i = 0; i < t.length; i++) {
      var c = t.charCodeAt(i);
      if (c < 0x80) n += 1; else if (c < 0x800) n += 2;
      else if (c >= 0xd800 && c <= 0xdbff) { n += 4; i++; } else n += 3;
    }
    return n;
  }
  function readNote(read) {
    if (!read) return '';
    var n = [];
    if (read.rest) n.push('残りの' + read.rest.toLocaleString('ja-JP') + '行は読み込んでいません。期間などで分けて読み込んでください。');
    if (read.noHeader) n.push('見出しの行が見つからなかったため、1行目から中身として読みました。下の「列の当てはめ」で、どの列が何かをお選びください。');
    if (read.subHeader) n.push('見出しが2行あったため、2行を合わせて見出しとして読みました。');
    if (read.joined) n.push('「1,000」のように "" で囲まれていない数字で列がずれていた' + read.joined + '行は、つなぎ直して読みました。');
    if (read.ragged) {
      var at = read.held && read.held.length ? '（' + read.held.join('・') + '行目' + (read.ragged > read.held.length ? 'など' : '') + '）' : '';
      n.push('列の数が見出しと合わず、どう読めばよいか決まらない行が' + read.ragged + '行あります' + at + '。この行は確認待ちとして、計算に入れていません。数字のカンマ（1,000 など）を "" で囲むか、カンマを消してから読み込み直してください。');
    }
    return n.join('');
  }

  // 日付が読めなかった行の知らせ（issues = { ambiguous: 件数, shortYear: 件数, unknown: 件数 }）
  function dateNote(issues) {
    if (!issues) return '';
    var n = [];
    if (issues.ambiguous) n.push('日付の月と日の順が分からない行が' + issues.ambiguous + '行あります（4/1/2026 など）。読み違えないよう、日付なしとして扱いました。2026/4/1 の形に直すと読めます。');
    if (issues.shortYear) n.push('年が2けたの日付が' + issues.shortYear + '行あります（26/4/1 など）。年を4けた（2026/4/1）に直すと読めます。');
    if (issues.unknown) n.push('読めない日付が' + issues.unknown + '行あります。2026/4/1 の形に直すと読めます。');
    return n.join('');
  }

  /*
   * 読み込みの入口をつなぐ。
   * opt = { zone, input, paste, pasteBtn, onText(text, info), onError(msg), passKey, wideRows, limitEl }
   */
  function setupInput(opt) {
    function openPaste() {
      var d = opt.paste && opt.paste.closest ? opt.paste.closest('details') : null;
      if (d) d.open = true;
    }
    // p＝操作した時点のパスの様子（refresh で確かめ直しを始める前に見る。始めた後だと、失敗していても「確かめています」になる）
    function tooBig(p) {
      var L = K.limits();
      if (!L.wide && p === 'checking') return 'パスを確かめています。少し待ってから、もう一度お選びください。いまは' + mb(L.bytes) + 'までのファイルなら読み込めます。';
      if (!L.wide && p === 'fail') return 'ファイルが大きすぎます。パスを確かめられなかったため、いまは' + mb(L.bytes) + 'までです。電波の良い所で、少し待ってからもう一度お選びください。確かめられると' + mb(K.WIDE.bytes) + 'まで読み込めます。';
      return 'ファイルが大きすぎます。' + mb(L.bytes) + 'までのファイルをお使いください。' +
        (L.wide ? '' : 'パスをお持ちの間は' + mb(K.WIDE.bytes) + 'まで読み込めます。') + '期間などで分けると読み込めます。';
    }
    function refresh() {
      applyLimits(opt.passKey, opt.wideRows);
      if (opt.limitEl) opt.limitEl.textContent = limitText();
      // 確かめに成功した時だけ、もう一度上限を当てはめる（失敗した時は、次に操作した時に確かめ直す）
      if (!K.limits().wide && opt.passKey) checkPass(opt.passKey, function (ok) { if (ok && !K.limits().wide) refresh(); });
    }
    // 続けて2つ選んだ時に、先に選んだ方の結果で上書きしないよう、いちばん新しい読み込みだけを使う
    var gen = 0;
    function readFile(f) {
      if (!f) return;
      var my = ++gen;
      var p = passPending(opt.passKey);
      refresh();
      if (/\.(xlsx|xlsm|xls|numbers|ods)$/i.test(f.name)) {
        openPaste();
        opt.onError('Excel などの表のファイルは、このままでは読み込めません。表をコピーして、下の「表を貼り付けて読み込む」の欄に貼り付けてください（欄を開きました）。または「名前を付けて保存」で「CSV UTF-8」を選んで保存し、そのファイルをお選びください。');
        return;
      }
      if (/\.pdf$/i.test(f.name)) {
        opt.onError('PDF は読み込めません。元の表（Excel や会計ソフト、レジ）から CSV を書き出してお使いください。');
        return;
      }
      if (f.size > K.MAX_BYTES) { opt.onError(tooBig(p)); return; }
      var fr = new FileReader();
      fr.onload = function () {
        if (my !== gen) return;
        var d = K.decode(fr.result);
        // 中身の無いファイルは、計算の側が何も返さず「読み込んでいます…」のまま止まるので、ここで知らせる
        if (!d.text.trim()) { opt.onError('ファイルの中身が空です。中身のある CSV をお選びください。'); return; }
        opt.onText(d.text, { name: f.name, encoding: d.encoding });
      };
      fr.onerror = function () { if (my === gen) opt.onError('ファイルを読み込めませんでした。'); };
      fr.readAsArrayBuffer(f);
    }
    refresh();
    opt.input.addEventListener('change', function () { readFile(opt.input.files[0]); opt.input.value = ''; });
    ['dragenter', 'dragover'].forEach(function (ev) {
      opt.zone.addEventListener(ev, function (e) { e.preventDefault(); opt.zone.classList.add('is-over'); });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      opt.zone.addEventListener(ev, function (e) { e.preventDefault(); opt.zone.classList.remove('is-over'); });
    });
    opt.zone.addEventListener('drop', function (e) {
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      readFile(f);
    });
    if (opt.paste && opt.pasteBtn) {
      opt.pasteBtn.addEventListener('click', function () {
        var t = opt.paste.value;
        gen++; // 読み込み中のファイルがあっても、貼り付けた表を優先する
        var p = passPending(opt.passKey);
        refresh();
        if (!t.trim()) { opt.onError('貼り付ける欄が空欄です。表を貼り付けてください。'); return; }
        if (byteSize(t) > K.MAX_BYTES) { opt.onError(tooBig(p)); return; }
        opt.onText(t, { name: '貼り付けた表', encoding: '' });
      });
    }
  }

  /*
   * 列の当てはめの欄を作る。変えたら onChange(map) を呼ぶ。
   * fields = [{ key, label }], headers = ['見出し', ...], map = { key: 列の番号 }
   */
  function renderMapping(box, fields, headers, map, onChange) {
    box.innerHTML = '';
    fields.forEach(function (f) {
      var wrap = document.createElement('label');
      wrap.className = 'bk-map-item' + (map[f.key] === undefined ? '' : ' is-set');
      var span = document.createElement('span');
      span.textContent = f.label;
      var sel = document.createElement('select');
      var none = document.createElement('option');
      none.value = '';
      none.textContent = '（使わない）';
      sel.appendChild(none);
      headers.forEach(function (h, i) {
        var o = document.createElement('option');
        o.value = String(i);
        o.textContent = (h || '（見出しなし）') + '［' + (i + 1) + '列目］';
        sel.appendChild(o);
      });
      sel.value = map[f.key] === undefined ? '' : String(map[f.key]);
      sel.addEventListener('change', function () {
        var m = Object.assign({}, map);
        if (sel.value === '') delete m[f.key]; else {
          var col = Number(sel.value);
          Object.keys(m).forEach(function (k) { if (m[k] === col) delete m[k]; }); // 1つの列は1つの項目だけ
          m[f.key] = col;
        }
        onChange(m);
      });
      wrap.appendChild(span);
      wrap.appendChild(sel);
      box.appendChild(wrap);
    });
  }

  // 文字をファイルとして保存させる（Excel で文字化けしないよう BOM を付ける）
  function download(name, text) {
    var blob = new Blob(['﻿' + text], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  function copy(text, btn) {
    var done = function () {
      var old = btn.textContent;
      btn.textContent = 'コピーしました';
      setTimeout(function () { btn.textContent = old; }, 1600);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { fallback(); });
    } else fallback();
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); done(); } catch (e) {}
      ta.remove();
    }
  }

  root.CsvUI = { esc: esc, setupInput: setupInput, applyLimits: applyLimits, checkPass: checkPass, limitText: limitText, readNote: readNote, dateNote: dateNote, byteSize: byteSize, renderMapping: renderMapping, download: download, copy: copy };
})(typeof self !== 'undefined' ? self : this);
