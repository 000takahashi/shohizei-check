// 有料のパス（買った印）を作る・確かめる。
// 形: v1.<期限の秒>.<パスの名前>-<でたらめなID>.<署名>。名前・メール・カードは入れない。
// 署名は HMAC-SHA256（鍵は Worker の秘密の値 PASS_SIGNING_SECRET）。鍵が無ければ、どの印も通さない。
const enc = new TextEncoder();
const CACHE_ORIGIN = 'https://shohizei-check.com'; // 返金の答えを置くキャッシュの住所（自分のサイト）

function b64url(bytes) {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function hmac(secret, text) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(await crypto.subtle.sign('HMAC', key, enc.encode(text)));
}

// 長さと中身で時間が変わらない比べ方
function sameText(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function signPass(secret, expiresAtSec, id) {
  if (!secret) throw new Error('PASS_SIGNING_SECRET is not set.');
  const body = `v1.${Math.floor(expiresAtSec)}.${String(id).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40)}`;
  return `${body}.${await hmac(secret, body)}`;
}

// 通れば { ok: true, expiresAt, id }、だめなら { ok: false, reason }
export async function verifyPass(secret, token, nowMs = Date.now()) {
  if (!secret) return { ok: false, reason: 'not_on_sale' };
  const m = /^(v1\.(\d{1,12})\.([A-Za-z0-9_-]{1,40}))\.([A-Za-z0-9_-]{20,80})$/.exec(String(token || '').slice(0, 200));
  if (!m) return { ok: false, reason: 'no_pass' };
  if (!sameText(await hmac(secret, m[1]), m[4])) return { ok: false, reason: 'bad_pass' };
  const expiresAt = Number(m[2]) * 1000;
  if (expiresAt <= nowMs) return { ok: false, reason: 'expired' };
  return { ok: true, expiresAt, id: m[3] };
}

// Authorization: Bearer <印> から印を取り出す
export function bearer(request) {
  const m = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') || '');
  return m ? m[1] : '';
}

// ---------- 返金・支払いの取り消し（2026-12-04） ----------
// パスの名前の終わりに支払いの番号（pi_…）がある時は、Stripe にその支払いを聞く。
// 返金された（全額）・カード会社へ取り消しを申し立てられた・支払いが済んでいない時は、期限の内でも止める。
// こちらは何も保存しない。聞いた答えは Cloudflare のキャッシュに少しの間だけ置く（Stripe に毎回聞かない）。
// Stripe に聞けない時は、払った方を止めない。
export const LIVE_OK_SEC = 600; // 使える答えを覚える時間（返金してから止まるまで、長くてこの時間）
export const LIVE_STOP_SEC = 86400; // 止める答えを覚える時間

export function piOfPass(id) {
  const m = /(?:^|-)(pi_[A-Za-z0-9]{8,40})$/.exec(String(id || ''));
  return m ? m[1] : '';
}

// 支払い（latest_charge を広げた PaymentIntent）が、もう使えない物か
export function paymentStopped(pi) {
  if (!pi || typeof pi !== 'object') return false;
  if (pi.status && pi.status !== 'succeeded') return true;
  const ch = pi.latest_charge && typeof pi.latest_charge === 'object' ? pi.latest_charge : null;
  if (!ch) return false;
  return ch.refunded === true || ch.disputed === true;
}

function liveCache(deps) {
  if ('cache' in deps) return deps.cache;
  try { return typeof caches !== 'undefined' && caches.default ? caches.default : null; } catch (e) { return null; }
}

// 止めるパスなら true。分からない時は false
export async function passStopped(env, id, deps = {}) {
  const pi = piOfPass(id);
  if (!pi || !env.STRIPE_SECRET_KEY) return false;
  const cache = liveCache(deps);
  const key = `${CACHE_ORIGIN}/__pass_live/${pi}`;
  if (cache) {
    try {
      const hit = await cache.match(key);
      if (hit) return (await hit.text()) === 'stop';
    } catch (e) { /* 聞きに行く */ }
  }
  let stop;
  try {
    const res = await (deps.fetch || fetch)(`https://api.stripe.com/v1/payment_intents/${pi}?expand[]=latest_charge`, { headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}` } });
    if (!res.ok) return false;
    stop = paymentStopped(await res.json());
  } catch (e) {
    return false;
  }
  if (cache) {
    try {
      await cache.put(key, new Response(stop ? 'stop' : 'ok', { headers: { 'Cache-Control': `max-age=${stop ? LIVE_STOP_SEC : LIVE_OK_SEC}` } }));
    } catch (e) { /* 覚えられないだけ */ }
  }
  return stop;
}

// 有料の機能の入口で使う: 印が本物で期限の内で、返金されていないか。だめなら { ok: false, reason }
export async function verifyLivePass(env, token, deps = {}) {
  const v = await verifyPass(env.PASS_SIGNING_SECRET, token, deps.now || Date.now());
  if (!v.ok) return v;
  if (await passStopped(env, v.id, deps)) return { ok: false, reason: 'refunded' };
  return v;
}
