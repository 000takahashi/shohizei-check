/* ご意見箱（2026-12-12）：ページの下（footer の上）に「役に立った・いまひとつ」と、ひとことの欄を出す。
   3サイトで同じファイル（直す時はそろえる）。送り先はこのサイトの /api/v1/feedback（src/voice.mjs）。
   名前・メールアドレスは聞かない。返事はしない。人には見えない欄（website）はロボット除け。 */
(function () {
  'use strict';
  var foot = document.querySelector('footer');
  if (!foot || document.getElementById('voiceBox')) return;
  var en = /^en/i.test(document.documentElement.lang || '');
  var T = en ? {
    h: 'Feedback', q: 'Was this page helpful?', good: 'Helpful', bad: 'Not really',
    thanks: 'Thank you. Your answer was sent.', more: 'If you like, tell us in a few words (optional, up to 400 characters).',
    send: 'Send', sent: 'Thank you. We will read it to improve the site.', fail: 'Could not send. Please try again later.',
    short: 'Please write at least 2 characters.',
    note: 'Please do not write your name, email address or phone number. We do not reply here, and we cannot answer individual tax questions.'
  } : {
    h: 'ご意見箱', q: 'このページは、お役に立ちましたか。', good: '役に立った', bad: 'いまひとつ',
    thanks: 'ありがとうございます。お答えを受け取りました。', more: 'よろしければ、ひとことお聞かせください（なくても大丈夫です・400字まで）。',
    send: '送る', sent: 'ありがとうございます。サイトを良くするために、運営者が読みます。', fail: '送れませんでした。時間をおいて、もう一度お試しください。',
    short: '2文字以上でお書きください。',
    note: 'お名前・メールアドレス・お電話番号は書かないでください。ここからのお返事はしていません。個別の税のご相談にはお答えできません。'
  };
  var css = '#voiceBox{box-sizing:border-box;width:calc(100% - 32px);margin:24px auto 8px;padding:16px 18px;max-width:720px;border:1px solid var(--line,#e3e3e3);border-radius:12px;background:var(--paper,#fff);color:var(--ink,#1a1a1a)}'
    + '#voiceBox h2{font-size:1.05rem;margin:0 0 6px}#voiceBox p{margin:6px 0}#voiceBox .vb-row{display:flex;gap:8px;flex-wrap:wrap;margin:8px 0}'
    + '#voiceBox button{min-height:44px;padding:8px 16px;border-radius:10px;border:1px solid var(--line-strong,#bbb);background:var(--field,#f7f7f7);color:inherit;font:inherit;cursor:pointer}'
    + '#voiceBox button[aria-pressed="true"]{border-color:var(--accent,#2563eb);box-shadow:0 0 0 2px var(--accent-ring,rgba(37,99,235,.25))}'
    + '#voiceBox button:disabled{opacity:.6;cursor:default}#voiceBox textarea{width:100%;box-sizing:border-box;min-height:84px;padding:10px;border-radius:10px;border:1px solid var(--line-strong,#bbb);background:var(--field,#fff);color:inherit;font:inherit}'
    + '#voiceBox .vb-note{font-size:.85rem;color:var(--muted,#666)}#voiceBox .vb-msg{font-weight:600}#voiceBox .vb-hp{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}';
  var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  var box = document.createElement('section');
  box.id = 'voiceBox'; box.setAttribute('aria-labelledby', 'voiceBoxH');
  function el(tag, attrs, text) { var e = document.createElement(tag); for (var k in attrs) e.setAttribute(k, attrs[k]); if (text) e.textContent = text; return e; }
  box.appendChild(el('h2', { id: 'voiceBoxH' }, T.h));
  box.appendChild(el('p', {}, T.q));
  var row = el('div', { 'class': 'vb-row' });
  var bGood = el('button', { type: 'button', 'aria-pressed': 'false' }, T.good);
  var bBad = el('button', { type: 'button', 'aria-pressed': 'false' }, T.bad);
  row.appendChild(bGood); row.appendChild(bBad); box.appendChild(row);
  var msg1 = el('p', { 'class': 'vb-msg', 'aria-live': 'polite' }); box.appendChild(msg1);
  var lab = el('label', { 'for': 'voiceBoxText' }, T.more); box.appendChild(lab);
  var ta = el('textarea', { id: 'voiceBoxText', maxlength: '400', rows: '3' }); box.appendChild(ta);
  var hp = el('input', { type: 'text', name: 'website', tabindex: '-1', autocomplete: 'off', 'aria-hidden': 'true', 'class': 'vb-hp' }); box.appendChild(hp);
  var row2 = el('div', { 'class': 'vb-row' });
  var bSend = el('button', { type: 'button' }, T.send); row2.appendChild(bSend); box.appendChild(row2);
  var msg2 = el('p', { 'class': 'vb-msg', 'aria-live': 'polite' }); box.appendChild(msg2);
  box.appendChild(el('p', { 'class': 'vb-note' }, T.note));
  foot.parentNode.insertBefore(box, foot);

  var mood = '';
  function page() { return (location.pathname + (location.hash || '')).toLowerCase().slice(0, 80); }
  function post(data) {
    data.page = page(); data.lang = en ? 'en' : 'ja'; data.website = hp.value;
    return fetch('/api/v1/feedback', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data), credentials: 'same-origin' })
      .then(function (r) { return r.json().then(function (j) { return r.ok && j && j.ok; }); })
      .catch(function () { return false; });
  }
  function pick(m, btn) {
    if (mood) return;
    mood = m; btn.setAttribute('aria-pressed', 'true'); bGood.disabled = bBad.disabled = true;
    post({ mood: m }).then(function (ok) {
      msg1.textContent = ok ? T.thanks : T.fail;
      if (!ok) { mood = ''; btn.setAttribute('aria-pressed', 'false'); bGood.disabled = bBad.disabled = false; }
    });
  }
  bGood.addEventListener('click', function () { pick('good', bGood); });
  bBad.addEventListener('click', function () { pick('bad', bBad); });
  bSend.addEventListener('click', function () {
    var t = ta.value.trim();
    if (t.length < 2) { msg2.textContent = T.short; return; }
    bSend.disabled = true; msg2.textContent = '';
    post({ text: t }).then(function (ok) {
      if (ok) { msg2.textContent = T.sent; ta.value = ''; ta.disabled = true; }
      else { msg2.textContent = T.fail; bSend.disabled = false; }
    });
  });
})();
