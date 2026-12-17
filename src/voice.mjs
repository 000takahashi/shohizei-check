// ご意見箱（2026-12-12、2026-12-16 に Codex の指摘で直した）：使った人の「役に立った・いまひとつ」と、ひとことを受け取って D1 にしまう。
// 3サイトで同じファイル（src/voice.mjs。直す時はそろえる。違うのは下の SITE と SITE_KEY だけ）。
// ・名前・メールアドレスの欄は無い。本文の中のメールアドレスと電話番号らしい数字は、しまう前に「できる範囲で」伏せる
//   （全角の数字や記号も半角にそろえてから見る。氏名などは見分けられないので、箱に「書かないでください」と書く）。
// ・IP は、同じ所からの連続投稿を止めるために Cloudflare の回数の制限（VOICE_RL）へ渡す。ご意見の記録には IP をしまわない。
// ・返事はしない（個別の税の相談の窓口に見えないように。税理士法の調べ 2026-12-04）。
// ・読むのは運営者だけ（ChronoDrawer の運営ページ /kanri/。夜9時のメールは件数だけ。chronodrawer の worker/voices.js）。
// ・いたずらの大量投稿の備え：人には見えない欄（website）に何か入っていたら黙って捨てる／同じ所から1分に3回まで（VOICE_RL）
//   ／1つのサイトで1日 DAY_MAX 件まで（数えるのとしまうのを1つの SQL で行い、同時に来ても超えない）／本文は MAX_TEXT 字・全体 4KB まで。
// ・AI やプログラムからも送れる。ブラウザの印（Origin）が無い呼び出しは src='api'（送り手は確かめていない）。GET で使い方を返す。
// しまう場所：D1「chronodrawer-reports」の ck_voice（wrangler.jsonc の COUNTS）。表はこのコードが初回に作る。
// 1年より古いものは、ここで書く時と、ChronoDrawer の毎晩の見回り（3サイトまとめて）で消す。
export const SITE = 'https://shohizei-check.com';
const HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const json = (data, status = 200, extra = {}) => new Response(JSON.stringify(data), { status, headers: { ...HEADERS, ...extra } });
// 本文を読む。大きさが先に分からない時も、読みながら max を超えた所でやめる
async function readJson(request, max) {
  if (Number(request.headers.get('content-length') || 0) > max) return { error: 'too_large', status: 413 };
  const parts = [];
  let size = 0;
  try {
    if (request.body) {
      const reader = request.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > max) { try { await reader.cancel(); } catch {} return { error: 'too_large', status: 413 }; }
        parts.push(value);
      }
    }
  } catch { return { error: 'bad_body', status: 400 }; }
  const buf = new Uint8Array(size);
  let o = 0;
  for (const p of parts) { buf.set(p, o); o += p.byteLength; }
  try { return { body: JSON.parse(new TextDecoder().decode(buf)) }; } catch { return { error: 'bad_json', status: 400 }; }
}

export const SITE_KEY = 'shohizei';
export const DAY_MAX = 100;
export const MAX_TEXT = 400;
export const KEEP_DAYS = 365;
export const VOICE_SQL = [
  "CREATE TABLE IF NOT EXISTS ck_voice (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, site TEXT NOT NULL, page TEXT NOT NULL DEFAULT '', mood TEXT NOT NULL DEFAULT '', text TEXT NOT NULL DEFAULT '', src TEXT NOT NULL DEFAULT 'web', lang TEXT NOT NULL DEFAULT 'ja', mailed INTEGER NOT NULL DEFAULT 0)",
  'CREATE INDEX IF NOT EXISTS ck_voice_at ON ck_voice (site, at)',
  'CREATE INDEX IF NOT EXISTS ck_voice_time ON ck_voice (at)',             // 運営ページ（この30日）と、古いものを消す時
  'CREATE INDEX IF NOT EXISTS ck_voice_mailed ON ck_voice (mailed, at)',   // 夜9時のまだ知らせていない分
];

// 電話番号の区切りに使われがちな記号（ハイフン・長音・ダッシュ・マイナスの仲間・中点・ピリオド・空白と改行・かっこ）。
// 文章の「ー」は書き換えない（番号らしい並びの中で区切りとして見るだけ。Codex 2026-12-16）
const SEP = '\\-\\s().\u30fb\u2010-\u2015\u2212\u30fc\uff70\ufe63';
const NUMBERISH = new RegExp(`\\+?[\\d(][\\d${SEP}]{7,}\\d`, 'g');
/** 数字の並びが、電話番号やカード・マイナンバーらしいか。値段などは残したい */
function looksPrivate(m) {
  const d = m.replace(/\D/g, '');
  if (/^\s*\+/.test(m)) return d.length >= 9;              // +81 などで始まる
  if (d.length >= 12) return true;                         // カード・マイナンバーなど、長い番号
  return d[0] === '0' && d.length >= 10 && d.length <= 11; // 日本の電話番号（0から始まる10〜11けた）
}
/** 並び全体は番号らしくない時（「1. 03-…」など前の数字とつながった時）も、中の電話番号の形の所だけ伏せる。
 *  数字の切れ目の後の 0（または「(0」）から、数字の区切りで終わる10〜11けたの所を探す（Codex 2026-12-16 の再々確認） */
function maskInside(m) {
  for (let i = 0; i < m.length; i++) {
    const c = m[i];
    if (!(c === '0' || (c === '(' && m[i + 1] === '0'))) continue;
    if (i > 0 && /\d/.test(m[i - 1])) continue; // 数字の途中からは始めない
    let digits = 0, end = -1;
    for (let j = i; j < m.length; j++) {
      if (/\d/.test(m[j])) {
        digits++;
        if (digits > 11) break;
        if ((digits === 10 || digits === 11) && !/\d/.test(m[j + 1] || '')) end = j + 1;
      }
    }
    if (end > 0) return m.slice(0, i) + '〔番号〕' + maskInside(m.slice(end));
  }
  return m;
}
/** 本文を整える：全角の英数字と記号を半角にそろえ（NFKC）、制御文字を消し、メールアドレスと電話番号らしい数字を伏せ、長さを切る */
export function cleanText(s) {
  return String(s ?? '')
    .normalize('NFKC')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/[\w.+-]+\s*@\s*[\w-]+(\s*\.\s*[\w-]+)+/g, '〔メール〕')
    .replace(NUMBERISH, m => (looksPrivate(m) ? '〔番号〕' : maskInside(m)))
    .trim()
    .slice(0, MAX_TEXT);
}

/** どのページからか（英小文字・数字・ハイフンの、3段までの住所だけ。数字が合わせて5つ以上ある住所や、それ以外の形は空） */
export function cleanPage(p) {
  const s = String(p ?? '').toLowerCase().replace(/index\.html$/, '').slice(0, 80);
  if (!/^\/(?:[a-z0-9-]{1,30}\/?){0,3}$/.test(s)) return '';
  return s.replace(/\D/g, '').length >= 5 ? '' : s; // 区切りの入った電話番号なども残さない
}

/** 受け取った中身を確かめる。だめなら null */
export function parseVoice(body, fromBrowser) {
  if (!body || typeof body !== 'object') return null;
  const mood = body.mood === 'good' || body.mood === 'bad' ? body.mood : '';
  const text = cleanText(body.text);
  if (!mood && text.length < 2) return null;
  return {
    mood, text,
    page: cleanPage(body.page),
    lang: body.lang === 'en' ? 'en' : 'ja',
    src: fromBrowser ? 'web' : 'api',
  };
}

const USAGE = {
  what: 'Feedback box for this calculator. Send a short comment about the site (not a tax question). No reply is given.',
  how: `POST ${SITE}/api/v1/feedback with JSON {"mood":"good"|"bad","text":"up to ${MAX_TEXT} characters","page":"/"}. At least mood or text is needed.`,
  rules: 'Do not include names, email addresses, phone numbers or other personal data. Individual tax questions are not answered.',
};

async function withTable(db, fn) {
  try { return await fn(); } catch (e) {
    if (!/no such table/i.test(String(e?.message || e))) throw e;
    for (const sql of VOICE_SQL) await db.prepare(sql).run();
    return fn();
  }
}

export async function onFeedback({ request, env }, now = Date.now()) {
  if (request.method === 'GET') return json(USAGE);
  if (request.method !== 'POST') return json({ ok: false, error: 'method' }, 405, { Allow: 'GET, POST' });
  const origin = request.headers.get('origin');
  if (origin && origin !== SITE) return json({ ok: false, error: 'origin' }, 403);
  const r = await readJson(request, 4 * 1024);
  if (r.error) return json({ ok: false, error: r.error }, r.status);
  if (r.body && r.body.website) return json({ ok: true }); // ロボット除け：黙って捨てる
  const v = parseVoice(r.body, !!origin);
  if (!v) return json({ ok: false, error: 'empty' }, 400);
  const db = env && env.COUNTS;
  if (!db) return json({ ok: false, error: 'unavailable' }, 503);
  if (env.VOICE_RL) {
    try {
      const { success } = await env.VOICE_RL.limit({ key: 'voice:' + (request.headers.get('cf-connecting-ip') || 'anon') });
      if (!success) return json({ ok: false, error: 'too_many' }, 429);
    } catch { /* 数えられない時は通す（1日の上限は下で守る） */ }
  }
  const at = new Date(now).toISOString();
  const dayStart = at.slice(0, 10) + 'T00:00:00.000Z';
  const old = new Date(now - KEEP_DAYS * 86400000).toISOString();
  try {
    // 数えるのと、しまうのを1つの文で（同時に来ても、1日の上限を超えない）
    const res = await withTable(db, () => db.batch([
      db.prepare('INSERT INTO ck_voice (at, site, page, mood, text, src, lang) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7 '
        + 'WHERE (SELECT COUNT(*) FROM ck_voice WHERE site = ?2 AND at >= ?8) < ?9')
        .bind(at, SITE_KEY, v.page, v.mood, v.text, v.src, v.lang, dayStart, DAY_MAX),
      db.prepare('DELETE FROM ck_voice WHERE site = ?1 AND at < ?2').bind(SITE_KEY, old),
    ]));
    if (!(res && res[0] && res[0].meta && res[0].meta.changes > 0)) return json({ ok: false, error: 'too_many' }, 429);
  } catch {
    return json({ ok: false, error: 'unavailable' }, 503); // しまえなかった時は「届いた」と言わない
  }
  return json({ ok: true });
}
