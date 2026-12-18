// ホーム画面に置いた時に、電波が無くても計算の画面を開けるようにする小さな仕組み（service worker）。
// - いつもは毎回ネットから新しいものを取る（古い税率や為替を出さない）。取れた物だけを手元に控える。
// - ページ（HTML）は先取りしない。開いた時に控える（先取りすると「見られた数」が増えてしまうため・src/count.mjs）。
// - ネットにつながらない時だけ、手元の控えを出す。
// - お金・鍵・AI 向けの窓口（/api/・/mcp）と、? の付いたアドレスの中身は控えない。
// 先取りの一覧は手で持つ。トップの画面に部品を足したら PRECACHE にも1行足す（tests/pwa.test.* が見張る）。
const CACHE = 'ck-shohizei-v1';
const PRECACHE = [
  "/manifest.webmanifest",
  "/pwa.js",
  "/favicon.svg",
  "/apple-touch-icon.png",
  "/icon-192.png",
  "/icon-512.png",
  "/share.css",
  "/csvkit.css",
  "/print.css",
  "/redesign.css",
  "/sens.css",
  "/recover.css",
  "/shopinfo.js",
  "/calc.js",
  "/share.js",
  "/csvkit.js",
  "/csvui.js",
  "/bulk.js",
  "/yoy.js",
  "/yoyui.js",
  "/yoy.css",
  "/adsui.js",
  "/sens.js",
  "/recover.js",
  "/voice.js",
  "/print.js",
  "/plancsv.js",
  "/icskit.js",
  "/yearkit.js",
  "/yearui.js",
  "/passui.js",
  "/planui.js"
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // 1つ取れなくても入れるのをやめない
    await Promise.allSettled(PRECACHE.map((u) => cache.add(new Request(u, { cache: 'reload' }))));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name !== CACHE) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

const OFFLINE_PAGE = '<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>電波がありません</title>'
  + '<body style="font-family:system-ui,sans-serif;padding:24px;line-height:1.8"><h1 style="font-size:1.2rem">電波がありません</h1>'
  + '<p>このページはまだ手元に控えていないため、開けませんでした。一度開いたことのある計算の画面は、電波が無くても使えます。</p>'
  + '<p><a href="/">計算の画面へ</a></p></body></html>';

function skip(url) {
  return url.pathname === '/mcp' || url.pathname.startsWith('/api/') || url.pathname === '/sw.js';
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || skip(url)) return;
  event.respondWith((async () => {
    try {
      const res = await fetch(req);
      if (res.ok && res.type === 'basic' && !url.search) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
      }
      return res;
    } catch (err) {
      const hit = await caches.match(req, { ignoreSearch: req.mode === 'navigate' });
      if (hit) return hit;
      if (req.mode === 'navigate') {
        // まだ開いたことの無いページ。トップの中身を別の住所で出すと部品の場所がずれて壊れるので、案内だけ出す
        return new Response(OFFLINE_PAGE, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }
      throw err;
    }
  })());
});
