// ご意見箱（2026-12-12）：使った人の「役に立った・いまひとつ」と、ひとことを受け取って D1 にしまう。
// 3サイトで同じファイル（src/voice.mjs。直す時はそろえる。違うのは下の SITE と SITE_KEY だけ）。
// ・名前・メールアドレス・IPアドレスは受け取らない、しまわない。本文の中のメールアドレスと電話番号らしい数字は、しまう前に伏せる。
// ・返事はしない（個別の税の相談の窓口に見えないように。税理士法の調べ 2026-12-04）。
// ・読むのは運営者だけ（ChronoDrawer の運営ページ /kanri/ と、夜9時のまとめのメール。chronodrawer の worker/kanri.js）。
// ・いたずらの大量投稿の備え：人には見えない欄（website）に何か入っていたら黙って捨てる／同じ所から1分に3回まで
//   （Cloudflare の回数の制限 VOICE_RL。IP はしまわない）／1つのサイトで1日 DAY_MAX 件まで／本文は MAX_TEXT 字まで。
// ・AI やプログラムからも送れる（ブラウザでない呼び出しは src='ai' の印つき）。GET で使い方を返す。
// しまう場所：D1「chronodrawer-reports」の ck_voice（wrangler.jsonc の COUNTS）。表はこのコードが初回に作る。1年より古いものは消す。
export const SITE = 'https://shohizei-check.com';
const HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const json = (data, status = 200, extra = {}) => new Response(JSON.stringify(data), { status, headers: { ...HEADERS, ...extra } });
async function readJson(request, max) {
  if (Number(request.headers.get('content-length') || 0) > max) return { error: 'too_large', status: 413 };
  let text;
  try { text = await request.text(); } catch { return { error: 'bad_body', status: 400 }; }
  if (new TextEncoder().encode(text).length > max) return { error: 'too_large', status: 413 };
  try { return { body: JSON.parse(text) }; } catch { return { error: 'bad_json', status: 400 }; }
}

export const SITE_KEY = 'shohizei';
export const DAY_MAX = 100;
export const MAX_TEXT = 400;
export const KEEP_DAYS = 365;
export const VOICE_SQL = [
  "CREATE TABLE IF NOT EXISTS ck_voice (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, site TEXT NOT NULL, page TEXT NOT NULL DEFAULT '', mood TEXT NOT NULL DEFAULT '', text TEXT NOT NULL DEFAULT '', src TEXT NOT NULL DEFAULT 'web', lang TEXT NOT NULL DEFAULT 'ja', mailed INTEGER NOT NULL DEFAULT 0)",
  'CREATE INDEX IF NOT EXISTS ck_voice_at ON ck_voice (site, at)',
];

/** 本文を整える：制御文字を消し、メールアドレスと電話番号らしい数字を伏せ、長さを切る */
export function cleanText(s) {
  return String(s ?? '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '〔メール〕')
    .replace(/(?:\+?\d[\d\-‐－ ()]{8,}\d)/g, m => (m.replace(/\D/g, '').length >= 10 ? '〔番号〕' : m))
    .trim()
    .slice(0, MAX_TEXT);
}

/** どのページからか（決まった形の住所だけ。それ以外は空） */
export function cleanPage(p) {
  const s = String(p ?? '').toLowerCase().slice(0, 80);
  return /^\/[a-z0-9._\/#-]*$/.test(s) ? s : '';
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
    src: fromBrowser ? 'web' : 'ai',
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
  try {
    const row = await withTable(db, () => db.prepare('SELECT COUNT(*) AS n FROM ck_voice WHERE site = ?1 AND at >= ?2').bind(SITE_KEY, dayStart).first());
    if (row && row.n >= DAY_MAX) return json({ ok: false, error: 'too_many' }, 429);
    const old = new Date(now - KEEP_DAYS * 86400000).toISOString();
    await db.batch([
      db.prepare('INSERT INTO ck_voice (at, site, page, mood, text, src, lang) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)').bind(at, SITE_KEY, v.page, v.mood, v.text, v.src, v.lang),
      db.prepare('DELETE FROM ck_voice WHERE site = ?1 AND at < ?2').bind(SITE_KEY, old),
    ]);
  } catch {
    return json({ ok: false, error: 'unavailable' }, 503); // しまえなかった時は「届いた」と言わない
  }
  return json({ ok: true });
}
