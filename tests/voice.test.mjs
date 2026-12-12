// ご意見箱（src/voice.mjs）の決まりを固定する
import test from 'node:test';
import assert from 'node:assert/strict';
import { onFeedback, cleanText, cleanPage, parseVoice, SITE, SITE_KEY, DAY_MAX, MAX_TEXT } from '../src/voice.mjs';

// D1 のまね：ck_voice の行を配列に持つ
function fakeDb({ fail = false } = {}) {
  const rows = [];
  let made = false;
  const db = {
    rows,
    prepare(sql) {
      return {
        sql, args: [],
        bind(...a) { this.args = a; return this; },
        async run() { if (/CREATE/.test(sql)) made = true; return {}; },
        async first() {
          if (fail) throw new Error('D1 down');
          if (!made) throw new Error('no such table: ck_voice');
          const [site, since] = this.args;
          return { n: rows.filter(r => r.site === site && r.at >= since).length };
        },
      };
    },
    async batch(stmts) {
      for (const s of stmts) {
        if (/^INSERT/.test(s.sql)) { const [at, site, page, mood, text, src, lang] = s.args; rows.push({ at, site, page, mood, text, src, lang }); }
        if (/^DELETE/.test(s.sql)) { const [site, old] = s.args; for (let i = rows.length - 1; i >= 0; i--) if (rows[i].site === site && rows[i].at < old) rows.splice(i, 1); }
      }
      return [];
    },
  };
  return db;
}
const post = (body, h = { origin: SITE }) => new Request(SITE + '/api/v1/feedback', { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: JSON.stringify(body) });

test('メールアドレスと電話番号らしい数字は伏せる。値段などの短い数字は残す', () => {
  assert.equal(cleanText('連絡は taro.y@example.co.jp まで'), '連絡は 〔メール〕 まで');
  assert.equal(cleanText('電話 090-1234-5678 です'), '電話 〔番号〕 です');
  assert.equal(cleanText('売上 1,200,000円で 8% のとき'), '売上 1,200,000円で 8% のとき');
  assert.equal(cleanText('a\u0000b'), 'ab');
  assert.equal(cleanText('あ'.repeat(1000)).length, MAX_TEXT);
});

test('ページの住所は決まった形だけ', () => {
  assert.equal(cleanPage('/guide/faq'), '/guide/faq');
  assert.equal(cleanPage('/#pass'), '/#pass');
  assert.equal(cleanPage('javascript:alert(1)'), '');
  assert.equal(cleanPage('/<x>'), '');
});

test('ボタンかひとことの、どちらかが要る。ブラウザでない呼び出しは ai の印', () => {
  assert.equal(parseVoice({}, true), null);
  assert.equal(parseVoice({ text: 'a' }, true), null);
  assert.deepEqual(parseVoice({ mood: 'good' }, true), { mood: 'good', text: '', page: '', lang: 'ja', src: 'web' });
  assert.equal(parseVoice({ mood: 'evil', text: 'とても使いやすい' }, false).src, 'ai');
  assert.equal(parseVoice({ mood: 'evil', text: 'とても使いやすい' }, false).mood, '');
});

test('受け取ってしまう。表が無ければ作る', async () => {
  const db = fakeDb();
  const res = await onFeedback({ request: post({ mood: 'bad', text: '数字の欄が分かりにくい', page: '/' }), env: { COUNTS: db } });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
  assert.equal(db.rows.length, 1);
  assert.equal(db.rows[0].site, SITE_KEY);
  assert.equal(db.rows[0].src, 'web');
  assert.equal(db.rows[0].text, '数字の欄が分かりにくい');
});

test('ロボット除けの欄に何か入っていたら、しまわずに ok だけ返す', async () => {
  const db = fakeDb();
  const res = await onFeedback({ request: post({ mood: 'good', website: 'http://spam' }), env: { COUNTS: db } });
  assert.equal(res.status, 200);
  assert.equal(db.rows.length, 0);
});

test('よそのサイトからは断る。空も断る', async () => {
  const db = fakeDb();
  assert.equal((await onFeedback({ request: post({ mood: 'good' }, { origin: 'https://evil.example' }), env: { COUNTS: db } })).status, 403);
  assert.equal((await onFeedback({ request: post({}), env: { COUNTS: db } })).status, 400);
  assert.equal(db.rows.length, 0);
});

test('AI やプログラムから（Origin なし）は ai の印でしまう。GET は使い方を返す', async () => {
  const db = fakeDb();
  const res = await onFeedback({ request: post({ text: 'The API worked well' }, {}), env: { COUNTS: db } });
  assert.equal(res.status, 200);
  assert.equal(db.rows[0].src, 'ai');
  const g = await onFeedback({ request: new Request(SITE + '/api/v1/feedback'), env: {} });
  assert.match((await g.json()).how, /api\/v1\/feedback/);
});

test('1日の上限を超えたら 429。回数の制限に当たったら 429', async () => {
  const db = fakeDb();
  const now = Date.parse('2027-01-10T05:00:00Z');
  for (let i = 0; i < DAY_MAX; i++) assert.equal((await onFeedback({ request: post({ mood: 'good' }), env: { COUNTS: db } }, now)).status, 200);
  assert.equal((await onFeedback({ request: post({ mood: 'good' }), env: { COUNTS: db } }, now)).status, 429);
  assert.equal((await onFeedback({ request: post({ mood: 'good' }), env: { COUNTS: db } }, now + 86400000)).status, 200); // 次の日は戻る
  const rl = { limit: async () => ({ success: false }) };
  assert.equal((await onFeedback({ request: post({ mood: 'good' }), env: { COUNTS: fakeDb(), VOICE_RL: rl } })).status, 429);
});

test('しまえない時は「届いた」と言わない', async () => {
  assert.equal((await onFeedback({ request: post({ mood: 'good' }), env: {} })).status, 503);
  assert.equal((await onFeedback({ request: post({ mood: 'good' }), env: { COUNTS: fakeDb({ fail: true }) } })).status, 503);
});

test('1年より古いものは消す', async () => {
  const db = fakeDb();
  const now = Date.parse('2027-06-01T00:00:00Z');
  await onFeedback({ request: post({ mood: 'good' }), env: { COUNTS: db } }, now - 400 * 86400000);
  await onFeedback({ request: post({ mood: 'bad' }), env: { COUNTS: db } }, now);
  assert.deepEqual(db.rows.map(r => r.mood), ['bad']);
});
