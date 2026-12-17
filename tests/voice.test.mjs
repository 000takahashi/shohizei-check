// ご意見箱（src/voice.mjs）の決まりを固定する
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { onFeedback, cleanText, cleanPage, parseVoice, SITE, SITE_KEY, DAY_MAX, MAX_TEXT } from '../src/voice.mjs';

// D1 のまね：node:sqlite に同じ SQL を流す（表は最初は無い）
function fakeDb({ fail = false } = {}) {
  const s = new DatabaseSync(':memory:');
  const conv = sql => sql.replace(/\?(\d+)/g, ':p$1');
  const named = args => Object.fromEntries(args.map((v, i) => ['p' + (i + 1), v]));
  const stmt = (sql, args = []) => ({
    sql, args,
    bind: (...a) => stmt(sql, a),
    async run() { if (fail) throw new Error('D1 down'); return { meta: { changes: Number(s.prepare(conv(sql)).run(named(args)).changes) } }; },
    async first() { if (fail) throw new Error('D1 down'); return s.prepare(conv(sql)).get(named(args)) ?? null; },
  });
  const db = {
    s,
    get rows() { try { return s.prepare('SELECT * FROM ck_voice ORDER BY id').all(); } catch { return []; } },
    prepare: sql => stmt(sql),
    async batch(list) {
      if (fail) throw new Error('D1 down');
      await Promise.resolve(); // 本物と同じく、ほかの呼び出しが割り込める間を作る
      s.exec('BEGIN');
      try { const out = list.map(x => x.run()); s.exec('COMMIT'); return Promise.all(out); } // 1つの batch は割り込まれない（D1 と同じ）
      catch (e) { s.exec('ROLLBACK'); throw e; }
    },
  };
  return db;
}
const post = (body, h = { origin: SITE }) => new Request(SITE + '/api/v1/feedback', { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: JSON.stringify(body) });

test('メールアドレスと電話番号らしい数字は伏せる。値段などの数字は残す', () => {
  assert.equal(cleanText('連絡は taro.y@example.co.jp まで'), '連絡は 〔メール〕 まで');
  assert.equal(cleanText('電話 090-1234-5678 です'), '電話 〔番号〕 です');
  assert.equal(cleanText('売上 1,200,000円で 8% のとき'), '売上 1,200,000円で 8% のとき');
  assert.equal(cleanText('a\u0000b'), 'ab');
  // 全角・長音・かっこ（Codex 2026-12-16 の例。架空の番号）
  assert.equal(cleanText('０９０－００００－００００'), '〔番号〕');
  assert.equal(cleanText('090ー0000ー0000'), '〔番号〕');
  assert.equal(cleanText('（０３）１２３４－５６７８'), '〔番号〕');
  assert.equal(cleanText('test＠example.com'), '〔メール〕');
  assert.equal(cleanText('090・0000・0000'), '〔番号〕');
  // 箇条書きの番号や前の行の数字とつながっても、電話番号の所は伏せる
  assert.equal(cleanText('1. 03-0000-0000'), '1. 〔番号〕');
  assert.equal(cleanText('1. 03-0000-0000\n2. 06-0000-0000'), '〔番号〕'); // 合わせて12けた以上は、まとめて伏せる（伏せすぎの側）
  assert.equal(cleanText('連絡先1\n03-0000-0000'), '連絡先1\n〔番号〕');
  assert.equal(cleanText('090.0000.0000'), '〔番号〕');
  assert.equal(cleanText('電話\n090\n0000\n0000'), '電話\n〔番号〕');
  // 文章の長音はそのまま（Codex 2026-12-16 の再確認）
  assert.equal(cleanText('データのコピー・エラー・カードの手数料・パスワード'), 'データのコピー・エラー・カードの手数料・パスワード');
  assert.equal(cleanText('税率は1.5%から8%へ'), '税率は1.5%から8%へ');
  assert.equal(cleanText('+81 90 0000 0000'), '〔番号〕');
  assert.equal(cleanText('番号 1234 5678 9012'), '番号 〔番号〕');
  // 伏せすぎない：値段・日付
  assert.equal(cleanText('売上1000000000円'), '売上1000000000円');
  assert.equal(cleanText('2026-12-16 10:00 に使いました'), '2026-12-16 10:00 に使いました');
  assert.equal(cleanText('あ'.repeat(1000)).length, MAX_TEXT);
});

test('ページの住所は決まった形だけ', () => {
  assert.equal(cleanPage('/guide/faq'), '/guide/faq');
  assert.equal(cleanPage('/'), '/');
  assert.equal(cleanPage('/guide/faq/'), '/guide/faq/');
  assert.equal(cleanPage('/kakei/index.html'), '/kakei/');
  assert.equal(cleanPage('/#pass'), '');
  assert.equal(cleanPage('/09000000000'), '');
  assert.equal(cleanPage('/090-0000-0000'), '');
  assert.equal(cleanPage('/03/0000/0000'), '');
  assert.equal(cleanPage('/guide/2027/'), '/guide/2027/');
  assert.equal(cleanPage('/a/b/c/d'), '');
  assert.equal(cleanPage('javascript:alert(1)'), '');
  assert.equal(cleanPage('/<x>'), '');
});

test('ボタンかひとことの、どちらかが要る。ブラウザでない呼び出しは api の印', () => {
  assert.equal(parseVoice({}, true), null);
  assert.equal(parseVoice({ text: 'a' }, true), null);
  assert.deepEqual(parseVoice({ mood: 'good' }, true), { mood: 'good', text: '', page: '', lang: 'ja', src: 'web' });
  assert.equal(parseVoice({ mood: 'evil', text: 'とても使いやすい' }, false).src, 'api');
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

test('AI やプログラムから（Origin なし）は api の印でしまう。GET は使い方を返す', async () => {
  const db = fakeDb();
  const res = await onFeedback({ request: post({ text: 'The API worked well' }, {}), env: { COUNTS: db } });
  assert.equal(res.status, 200);
  assert.equal(db.rows[0].src, 'api');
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

test('99件ある所へ2件が同時に来ても、100件で止まる（片方は 429）', async () => {
  const db = fakeDb();
  const now = Date.parse('2027-01-10T05:00:00Z');
  for (let i = 0; i < DAY_MAX - 1; i++) await onFeedback({ request: post({ mood: 'good' }), env: { COUNTS: db } }, now);
  const res = await Promise.all([1, 2].map(() => onFeedback({ request: post({ mood: 'bad' }), env: { COUNTS: db } }, now)));
  assert.deepEqual(res.map(r => r.status).sort(), [200, 429]);
  assert.equal(db.rows.length, DAY_MAX);
});

test('4KB を超える本文は、大きさの知らせが無くても読みながら断る', async () => {
  const big = new TextEncoder().encode(JSON.stringify({ text: 'あ'.repeat(3000) }));
  const body = new ReadableStream({ start(c) { for (let i = 0; i < big.length; i += 512) c.enqueue(big.slice(i, i + 512)); c.close(); } });
  const req = new Request(SITE + '/api/v1/feedback', { method: 'POST', headers: { origin: SITE }, body, duplex: 'half' });
  const db = fakeDb();
  assert.equal((await onFeedback({ request: req, env: { COUNTS: db } })).status, 413);
  assert.equal(db.rows.length, 0);
});

test('しまう時に、全角の電話番号も伏せてある', async () => {
  const db = fakeDb();
  await onFeedback({ request: post({ text: '電話は０９０－００００－００００です' }), env: { COUNTS: db } });
  assert.equal(db.rows[0].text, '電話は〔番号〕です');
});
